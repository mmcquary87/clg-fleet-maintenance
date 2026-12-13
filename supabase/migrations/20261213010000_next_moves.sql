-- Next moves: OS proposes the next action (with a ready-to-send message) and nudges the team in Teams.
-- Stage 1 (this migration): OS DRAFTS, a person SENDS. Nothing is ever sent to a driver, customer or vendor by OS.
-- The table already records channel / recipient / sent-by so a later stage can add auto-send per kind of move.
--
-- Sources of a move: 'manual' (someone, or Claude on request, adds it) and 'rule' (generate_next_moves()).
-- Rule 1 -- repeat repairs: a driver who is EMPTY (no load, not on home time) whose unit has had N or more repair
-- work orders in the last D days gets a "send to a PM / service stop" move with a draft to the driver.
-- N and D are Dispatch rules (nextmoves.repair_visits, nextmoves.repair_days), starting values NOT yet confirmed.
--
-- BACK OUT: select cron.unschedule('next-moves-run'); drop table next_moves cascade; drop functions next_move_*, generate_next_moves, run_next_moves;
--   delete from dispatch_rules where key like 'nextmoves.%';

insert into public.dispatch_rules (key, category, label, value_num, value_text, unit, note, confirmed, sort_order) values
  ('nextmoves.repair_visits', 'constant', 'Repeat repairs: visits that trigger a service move', 3, null, 'work orders', 'An empty driver whose truck has this many repair work orders inside the window below gets a "send to PM / service" next move. Starting value -- not yet confirmed.', false, 500),
  ('nextmoves.repair_days',   'constant', 'Repeat repairs: window',                              7, null, 'days',        'Look-back window for the repair count above. Starting value -- not yet confirmed.', false, 501)
on conflict (key) do nothing;

create table if not exists public.next_moves (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  kind              text not null check (kind in ('driver_service', 'empties_request', 'customer_update', 'other')),
  title             text not null,
  why               text,
  audience          text not null check (audience in ('driver', 'customer', 'vendor', 'internal')),
  recipient_name    text,
  recipient_contact text,                       -- email address or phone number, when known
  channel           text not null default 'email' check (channel in ('email', 'text', 'teams', 'call')),
  subject           text,
  body              text,
  priority          int not null default 2 check (priority in (1, 2, 3)),   -- 1 = do first
  status            text not null default 'open' check (status in ('open', 'sent', 'done', 'dismissed')),
  source            text not null default 'manual' check (source in ('manual', 'rule')),
  dedupe_key        text unique,
  related_driver    text,
  related_unit      text,
  related_customer  text,
  notified_at       timestamptz,                -- when the Teams nudge went out
  sent_at           timestamptz,
  closed_note       text,
  updated_by        text,
  updated_at        timestamptz not null default now()
);
create index if not exists next_moves_status_idx on public.next_moves (status, priority, created_at desc);

alter table public.next_moves enable row level security;
drop policy if exists next_moves_select on public.next_moves;
create policy next_moves_select on public.next_moves for select using (public.dispatch_can_view());
revoke all on public.next_moves from anon;
revoke insert, update, delete on public.next_moves from authenticated;
grant select on public.next_moves to authenticated;

create or replace function public.next_move_add(
  p_title text, p_why text, p_audience text, p_recipient text, p_contact text, p_channel text, p_subject text, p_body text,
  p_priority int default 2, p_kind text default 'other')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  if auth.role() <> 'authenticated' or not public.dispatch_can_view() then raise exception 'Not allowed'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'A title is required'; end if;
  insert into public.next_moves (kind, title, why, audience, recipient_name, recipient_contact, channel, subject, body, priority, source, updated_by)
  values (p_kind, btrim(p_title), nullif(btrim(p_why), ''), p_audience, nullif(btrim(p_recipient), ''), nullif(btrim(p_contact), ''), p_channel,
          nullif(btrim(p_subject), ''), p_body, p_priority, 'manual', public.actor_name())
  returning id into v_id;
  return v_id;
end;
$$;

-- Edit the draft before sending.
create or replace function public.next_move_edit(p_id uuid, p_recipient text, p_contact text, p_subject text, p_body text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'authenticated' or not public.dispatch_can_view() then raise exception 'Not allowed'; end if;
  update public.next_moves set recipient_name = nullif(btrim(p_recipient), ''), recipient_contact = nullif(btrim(p_contact), ''),
    subject = nullif(btrim(p_subject), ''), body = p_body, updated_by = public.actor_name(), updated_at = now() where id = p_id;
end;
$$;

-- open -> sent | done | dismissed (and back to open). 'sent' stamps who/when.
create or replace function public.next_move_set_status(p_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'authenticated' or not public.dispatch_can_view() then raise exception 'Not allowed'; end if;
  if p_status not in ('open', 'sent', 'done', 'dismissed') then raise exception 'Bad status'; end if;
  update public.next_moves set status = p_status,
    sent_at = case when p_status = 'sent' then now() else sent_at end,
    closed_note = coalesce(nullif(btrim(p_note), ''), closed_note),
    updated_by = public.actor_name(), updated_at = now() where id = p_id;
end;
$$;
revoke all on function public.next_move_add(text, text, text, text, text, text, text, text, int, text), public.next_move_edit(uuid, text, text, text, text),
  public.next_move_set_status(uuid, text, text) from public, anon;
grant execute on function public.next_move_add(text, text, text, text, text, text, text, text, int, text), public.next_move_edit(uuid, text, text, text, text),
  public.next_move_set_status(uuid, text, text) to authenticated;

-- Rule 1: empty driver + repeat repairs. Runs as the service role (edge function) or a dispatch user pressing "Check now".
create or replace function public.generate_next_moves()
returns int
language plpgsql
security definer
set search_path = public
set statement_timeout = '60s'
as $$
declare
  v_visits int := coalesce((select value_num from public.dispatch_rules where key = 'nextmoves.repair_visits'), 3);
  v_days   int := coalesce((select value_num from public.dispatch_rules where key = 'nextmoves.repair_days'), 7);
  v_today  date := (now() at time zone 'America/New_York')::date;
  r record; n int := 0; v_id uuid;
begin
  if not (auth.role() = 'service_role' or (auth.role() = 'authenticated' and public.dispatch_can_view())) then raise exception 'Not allowed'; end if;
  for r in
    select c.driver_id, c.driver_name, c.unit_number, c.empty_point, c.hours_available, d.phone_number,
           count(w.id) as visits, string_agg(distinct w.category::text, ', ') as cats, min(w.date_opened) as first_day
    from public.dispatch_driver_capacity_v c
    join public.work_orders w on w.unit_id = c.unit_id
      and w.date_opened >= v_today - v_days and not coalesce(w.voided, false) and coalesce(w.is_estimate, false) = false
      and w.category::text not in ('Mid-Trip Inspection', 'Annual Inspection')
    left join public.drivers d on d.id = c.driver_id
    where c.load_number is null and c.empty_point is not null and not coalesce(c.on_home_time, false) and c.unit_id is not null
    group by c.driver_id, c.driver_name, c.unit_number, c.empty_point, c.hours_available, d.phone_number
    having count(w.id) >= v_visits
  loop
    v_id := null;
    insert into public.next_moves (kind, title, why, audience, recipient_name, recipient_contact, channel, subject, body, priority, source, dedupe_key, related_driver, related_unit)
    values ('driver_service',
      'Send ' || r.driver_name || ' (truck ' || r.unit_number || ') to a PM / service stop',
      r.driver_name || ' is empty in ' || r.empty_point || ' and truck ' || r.unit_number || ' has had ' || r.visits || ' repair work orders since ' || to_char(r.first_day, 'Mon FMDD') || ' (' || r.cats || '). Use the empty time to get it fully serviced.',
      'driver', r.driver_name, r.phone_number, 'text', null,
      split_part(r.driver_name, ' ', 1) || ' -- truck ' || r.unit_number || ' has needed a lot of repair stops lately (' || r.cats || '). You are empty in ' || r.empty_point ||
        ' right now, so let''s use the time to get a full PM/service done. Head to Xpress Lube or a Love''s service center nearby, call me with which one you are going to, and send me the paperwork when it is done.',
      1, 'rule', 'repair:' || r.driver_id || ':' || v_today, r.driver_name, r.unit_number)
    on conflict (dedupe_key) do nothing
    returning id into v_id;
    if v_id is not null then n := n + 1; end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.generate_next_moves() from public, anon;
grant execute on function public.generate_next_moves() to authenticated, service_role;

-- Seeds from Michael (Dec 13): drafts only; contacts to be filled in.
insert into public.next_moves (kind, title, why, audience, recipient_name, channel, subject, body, priority, source, dedupe_key, related_customer, updated_by) values
  ('empties_request', 'Ask Rincon to release empty trailers',
   'Rincon is holding about 10 of our trailers and we need empties for Friday/Saturday. (Source: Michael, Dec 13 -- OS has no trailer-pool data yet, so the count is not verified.)',
   'customer', 'Rincon', 'email', 'Empty CLG trailers needed',
   E'Hi Rincon team,\n\nWe believe you are holding about 10 of our trailers, and we need empties back for this Friday and Saturday. Could you let us know how many are empty and ready to go right now, and when we can pick them up?\n\nA count and a pickup window is all we need. Thank you for the help.\n\nCLG Transportation Dispatch',
   1, 'manual', 'seed:rincon-empties-2026-12-13', 'Rincon', 'Claude (from Michael)'),
  ('customer_update', 'Tell Kamps why their empty is delayed (Kroger over limit)',
   'Kamps is not getting an empty from Kroger because Kroger is 1 over their trailer limit. (Source: Michael, Dec 13 -- not in OS data.)',
   'customer', 'Kamps Pallets', 'email', 'Update on your empty trailer',
   E'Hi,\n\nA quick update on your empty trailer: the empty we planned to pull from Kroger is held up because Kroger is one trailer over their limit. We are working on another way to get you an empty and will confirm the plan by [time].\n\nIf you have an empty on site that you can release to us in the meantime, please let us know.\n\nCLG Transportation Dispatch',
   1, 'manual', 'seed:kamps-kroger-limit-2026-12-13', 'Kamps Pallets Jacksonville', 'Claude (from Michael)')
on conflict (dedupe_key) do nothing;

-- Every 15 minutes: an edge function generates rule-based moves and nudges Teams about new open ones (no-op without TEAMS_WEBHOOK_URL).
create or replace function public.run_next_moves()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare rid bigint;
begin
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/next-moves-run',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb) into rid;
  return rid;
end;
$$;
revoke all on function public.run_next_moves() from public, anon, authenticated;
grant execute on function public.run_next_moves() to service_role;

select cron.unschedule('next-moves-run') where exists (select 1 from cron.job where jobname = 'next-moves-run');
select cron.schedule('next-moves-run', '*/15 * * * *', $cron$select public.run_next_moves();$cron$);
