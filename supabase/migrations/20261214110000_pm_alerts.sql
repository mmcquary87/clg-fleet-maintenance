-- PM ALERTS (equipment team now; drivers later).
-- Mileage PM countdown per active truck: next due = last_pm_odometer + pm_interval_miles, miles left = next due - odometer.
-- An alert fires once per stage of each PM cycle: 5,000 mi left (~2 weeks), 2,500, 1,000, PM due (0), then every 1,000 mi past
-- due (1,000 over, 2,000 over, ...). Stages are rules in Dispatch -> Rules (pm_alerts.*), confirmed by the owner Dec 14 2026.
-- Only the most urgent stage reached is alerted (a truck first seen at 900 mi left gets the 1,000 alert, not three).
-- Each alert:
--   * is logged in pm_alerts (one row per truck + PM cycle + stage);
--   * opens / escalates ONE internal Next move per truck PM cycle (dedupe pm:<unit>:<due odometer>; Teams post once the webhook
--     is set; an escalation re-opens it and re-posts); recording the PM (new last_pm_odometer) closes it;
--   * carries a ready-to-send driver message for the driver signed into that truck in the Samsara app.
-- DRIVER SENDING IS OFF: pm_alerts.driver_send_enabled = 0. Nothing is sent to a driver until a person turns it on AND a sender
-- is connected (Samsara driver messaging needs an API token with message-write permission; Alvys' public API has no messaging).
-- Runs every hour at :17 (pure SQL).

create table if not exists public.pm_alerts (
  id                 uuid primary key default gen_random_uuid(),
  unit_id            uuid not null references public.units(id) on delete cascade,
  unit_number        text,
  next_due_odometer  numeric not null,
  stage              int not null,             -- 5000 / 2500 / 1000 / 0 / -1000 / -2000 ...
  miles_left         int,                      -- at the time of the alert (negative = overdue)
  odometer           numeric,
  driver_id          text,
  driver_name        text,
  samsara_driver_id  text,
  driver_message     text,
  driver_send_status text not null default 'not_enabled' check (driver_send_status in ('not_enabled','pending','sent','failed','no_driver')),
  driver_sent_at     timestamptz,
  next_move_id       uuid,
  created_at         timestamptz not null default now(),
  unique (unit_id, next_due_odometer, stage)
);
create index if not exists pm_alerts_unit_created on public.pm_alerts (unit_id, created_at desc);
alter table public.pm_alerts enable row level security;
drop policy if exists pm_alerts_read on public.pm_alerts;
create policy pm_alerts_read on public.pm_alerts for select using (auth.role() = 'authenticated');

insert into public.dispatch_rules (key, category, label, value_num, unit, note, confirmed, sort_order) values
  ('pm_alerts.first_miles',     'constant', 'First heads-up (miles before PM due)', 5000, 'mi', 'About 2 weeks of driving.', true, 10),
  ('pm_alerts.second_miles',    'constant', 'Second alert (miles before PM due)',   2500, 'mi', null, true, 11),
  ('pm_alerts.third_miles',     'constant', 'Third alert (miles before PM due)',    1000, 'mi', null, true, 12),
  ('pm_alerts.overdue_every',   'constant', 'Repeat every N miles past due',        1000, 'mi', 'PM due alert fires at 0, then again every N miles over.', true, 13),
  ('pm_alerts.driver_send_enabled', 'constant', 'Send PM alerts to drivers (1 = on)', 0, null, 'Off until a driver messaging channel is connected and approved.', true, 14)
on conflict (key) do nothing;

-- Which alert stage a miles-left value has reached (null = not yet within the first heads-up).
create or replace function public.pm_alert_stage(p_miles_left numeric, p_first numeric, p_second numeric, p_third numeric, p_every numeric)
returns int language sql immutable set search_path = public as $$
  select case
    when p_miles_left is null then null
    when p_miles_left > p_first then null
    when p_miles_left > p_second then p_first::int
    when p_miles_left > p_third then p_second::int
    when p_miles_left > 0 then p_third::int
    when p_miles_left > -p_every then 0
    else -(floor(-p_miles_left / p_every) * p_every)::int
  end;
$$;

create or replace function public.pm_alert_driver_message(p_first_name text, p_unit text, p_stage int, p_miles_left int, p_due numeric)
returns text language sql immutable set search_path = public as $$
  select 'Hi ' || coalesce(nullif(p_first_name, ''), 'there') || ', ' ||
    case
      when p_stage > 0 then 'truck ' || p_unit || ' is due for its PM service in about ' || to_char(greatest(p_miles_left, 0), 'FM999,999') ||
                           ' miles (due at ' || to_char(p_due, 'FM9,999,999') || ' on the odometer). Please work with dispatch to get it scheduled. Thanks!'
      when p_stage = 0 then 'truck ' || p_unit || ' is now due for its PM service (due at ' || to_char(p_due, 'FM9,999,999') ||
                           ' on the odometer). Please contact the equipment team today to get it in. Thanks!'
      else 'truck ' || p_unit || ' is now ' || to_char(-p_miles_left, 'FM999,999') || ' miles past its PM service (due at ' ||
           to_char(p_due, 'FM9,999,999') || '). Please contact the equipment team today so we can get it serviced. Thanks!'
    end;
$$;

create or replace function public.generate_pm_alerts()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; n_alerts int := 0; n_closed int := 0; mv uuid; msg text; v_stage int; prev_stage int;
  f numeric := coalesce((select value_num from dispatch_rules where key = 'pm_alerts.first_miles'), 5000);
  s numeric := coalesce((select value_num from dispatch_rules where key = 'pm_alerts.second_miles'), 2500);
  t numeric := coalesce((select value_num from dispatch_rules where key = 'pm_alerts.third_miles'), 1000);
  e numeric := greatest(coalesce((select value_num from dispatch_rules where key = 'pm_alerts.overdue_every'), 1000), 100);
  send_on boolean := coalesce((select value_num from dispatch_rules where key = 'pm_alerts.driver_send_enabled'), 0) = 1;
begin
  for r in
    select u.id, u.number, u.odometer, (u.last_pm_odometer + u.pm_interval_miles) as due,
           (u.last_pm_odometer + u.pm_interval_miles - u.odometer)::int as left_mi,
           ds.driver_id, ds.driver_name, ds.samsara_driver_id
    from units u
    left join lateral (select s2.driver_id, s2.driver_name, s2.samsara_driver_id from driver_app_sessions s2
                       where s2.vehicle_id = u.samsara_vehicle_id and s2.last_seen > now() - interval '3 days'
                       order by s2.last_seen desc limit 1) ds on true
    where u.type = 'Truck' and u.is_active and u.odometer is not null
      and u.last_pm_odometer is not null and coalesce(u.pm_interval_miles, 0) > 0
  loop
    v_stage := public.pm_alert_stage(r.left_mi, f, s, t, e);
    continue when v_stage is null;
    -- Most urgent stage already alerted for this cycle; only a more urgent (lower) stage is new.
    select min(stage) into prev_stage from pm_alerts where unit_id = r.id and next_due_odometer = r.due;
    continue when prev_stage is not null and prev_stage <= v_stage;

    msg := public.pm_alert_driver_message(split_part(coalesce(r.driver_name, ''), ' ', 1), r.number, v_stage, r.left_mi, r.due);

    insert into next_moves (kind, title, why, audience, channel, subject, body, priority, source, dedupe_key, related_driver, related_unit, status, notified_at, updated_at, updated_by)
    values ('driver_service',
            'PM: truck ' || r.number || case when v_stage > 0 then ' due in ' || to_char(r.left_mi, 'FM999,999') || ' mi'
                                             when v_stage = 0 then ' PM is due now'
                                             else ' is ' || to_char(-r.left_mi, 'FM999,999') || ' mi past PM' end,
            'Odometer ' || to_char(r.odometer, 'FM9,999,999') || ', PM due at ' || to_char(r.due, 'FM9,999,999') || '. Driver in the truck (Samsara): ' ||
              coalesce(r.driver_name, 'nobody signed in') || '. Schedule the PM' || case when v_stage <= 0 then ' now.' else '.' end,
            'internal', 'teams', 'PM alert: truck ' || r.number,
            'Message for the driver (not sent automatically):' || chr(10) || msg,
            case when v_stage <= 0 then 1 when v_stage <= t then 2 else 3 end,
            'rule', 'pm:' || r.id || ':' || r.due, r.driver_name, r.number, 'open', null, now(), 'pm-alerts')
    on conflict (dedupe_key) do update set
      title = excluded.title, why = excluded.why, body = excluded.body, priority = excluded.priority, related_driver = excluded.related_driver,
      status = 'open', notified_at = null, closed_note = null, updated_at = now(), updated_by = 'pm-alerts'
    returning id into mv;

    insert into pm_alerts (unit_id, unit_number, next_due_odometer, stage, miles_left, odometer, driver_id, driver_name, samsara_driver_id,
                           driver_message, driver_send_status, next_move_id)
    values (r.id, r.number, r.due, v_stage, r.left_mi, r.odometer, r.driver_id, r.driver_name, r.samsara_driver_id, msg,
            case when not send_on then 'not_enabled' when r.samsara_driver_id is null then 'no_driver' else 'pending' end, mv)
    on conflict (unit_id, next_due_odometer, stage) do nothing;
    n_alerts := n_alerts + 1;
  end loop;

  -- PM recorded (due odometer moved on) or truck no longer tracked: close the cycle's open item.
  update next_moves m set status = 'done', closed_note = 'PM recorded or truck no longer tracked', updated_at = now(), updated_by = 'pm-alerts'
  where m.status = 'open' and m.dedupe_key like 'pm:%'
    and not exists (select 1 from units u where m.dedupe_key = 'pm:' || u.id || ':' || (u.last_pm_odometer + u.pm_interval_miles)
                    and u.is_active and u.type = 'Truck');
  get diagnostics n_closed = row_count;
  return jsonb_build_object('alerts', n_alerts, 'closed', n_closed);
end $$;
revoke all on function public.generate_pm_alerts() from public, anon, authenticated;

-- Latest alert per truck for the current PM cycle (Units page panel).
create or replace function public.pm_alerts_current()
returns table (unit_id uuid, unit_number text, stage int, miles_left_now int, next_due_odometer numeric, odometer numeric, driver_name text,
               driver_message text, driver_send_status text, alerted_at timestamptz)
language sql stable security definer set search_path = public as $$
  select distinct on (a.unit_id) a.unit_id, a.unit_number, a.stage, (a.next_due_odometer - u.odometer)::int, a.next_due_odometer, u.odometer,
         a.driver_name, a.driver_message, a.driver_send_status, a.created_at
  from pm_alerts a join units u on u.id = a.unit_id
  where auth.role() = 'authenticated' and u.is_active and a.next_due_odometer = u.last_pm_odometer + u.pm_interval_miles
  order by a.unit_id, a.stage asc, a.created_at desc;
$$;
revoke all on function public.pm_alerts_current() from public, anon;
grant execute on function public.pm_alerts_current() to authenticated;

select cron.unschedule('pm-alerts') where exists (select 1 from cron.job where jobname = 'pm-alerts');
select cron.schedule('pm-alerts', '17 * * * *', $cron$select public.generate_pm_alerts();$cron$);
insert into public.sync_expectations (job, label, max_age, alerts_on) values ('pm-alerts', 'PM alerts', interval '3 hours', true)
on conflict (job) do nothing;
