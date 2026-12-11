-- Weekly coaching recap (Drivers > Coaching).
--
-- Every Monday at 8:00 AM Eastern the recap is generated from the live scorecard: every driver under 80 on the
-- 60-day overall score (grace-period / no-data drivers have a null score and are excluded), lowest first, with the
-- behaviors behind the score (speeding, safety events, HOS, missing DVIRs, manual infractions) counted over the
-- 60-day window, this week (last 7 days) and the week before, so NEW behaviors stand out. One row per driver per
-- week in coaching_items; the people who coach (admin / dispatcher / safety) record the outcome there
-- (Coached / Needs follow-up / Not yet + a note), which is the coaching log.
--
-- Behavior counts mirror the scorecard's own rules (driver_safety_scorecard_range, 20261112020000): speeding is
-- counted in episodes by worst severity, only safety labels / HOS descriptions that map to a scored infraction
-- count, dismissed events are ignored, and Missing DVIRs come from missing_dvirs.
--
-- BACK OUT: select cron.unschedule('coaching-weekly-recap'); drop function run_weekly_coaching_recap();
--   drop function generate_coaching_recap(boolean); drop function coaching_behavior_counts(timestamptz, timestamptz);
--   drop table coaching_items; drop function coaching_can_view();

create or replace function public.coaching_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'dispatcher', 'safety'));
$$;
revoke all on function public.coaching_can_view() from public, anon;
grant execute on function public.coaching_can_view() to authenticated;

create table if not exists public.coaching_items (
  id               uuid primary key default gen_random_uuid(),
  week_start       date not null,                 -- the Monday (Eastern) the recap is for
  driver_id        text not null references public.drivers(id),
  driver_name      text not null,
  rank             integer not null,              -- 1 = lowest score
  overall_score    numeric not null,
  prior_score      numeric,                       -- same 60-day window, ending a week earlier
  speeding_score   numeric,
  safety_score     numeric,
  hos_score        numeric,                       -- includes missing DVIRs and manual infractions
  missing_dvirs_60d integer not null default 0,
  weeks_on_list    integer not null default 1,    -- consecutive weeks under 80, this one included
  focus            jsonb not null default '[]'::jsonb, -- [{category, behavior, count_60d, count_week, count_prior_week, is_new, points}]
  prior_status     text,                          -- last week's coaching status for this driver
  prior_notes      text,
  status           text not null default 'open' check (status in ('open', 'coached', 'follow_up', 'not_yet')),
  notes            text,
  updated_by       text,
  updated_at       timestamptz,
  created_at       timestamptz not null default now(),
  unique (week_start, driver_id)
);
create index if not exists idx_coaching_items_week on public.coaching_items (week_start desc, rank);

alter table public.coaching_items enable row level security;
drop policy if exists coaching_items_select on public.coaching_items;
create policy coaching_items_select on public.coaching_items for select using (public.coaching_can_view());
drop policy if exists coaching_items_update on public.coaching_items;
create policy coaching_items_update on public.coaching_items for update
  using (public.coaching_can_view()) with check (public.coaching_can_view());

-- People record the outcome (status / notes) only; the scores and behaviors are the recap and can't be edited.
create or replace function public.coaching_items_only_log()
returns trigger
language plpgsql
as $$
begin
  if auth.role() = 'service_role' or auth.uid() is null then
    return new;
  end if;
  new.week_start := old.week_start; new.driver_id := old.driver_id; new.driver_name := old.driver_name;
  new.rank := old.rank; new.overall_score := old.overall_score; new.prior_score := old.prior_score;
  new.speeding_score := old.speeding_score; new.safety_score := old.safety_score; new.hos_score := old.hos_score;
  new.missing_dvirs_60d := old.missing_dvirs_60d; new.weeks_on_list := old.weeks_on_list; new.focus := old.focus;
  new.prior_status := old.prior_status; new.prior_notes := old.prior_notes; new.created_at := old.created_at;
  return new;
end;
$$;
drop trigger if exists trg_coaching_items_only_log on public.coaching_items;
create trigger trg_coaching_items_only_log before update on public.coaching_items
  for each row execute function public.coaching_items_only_log();

revoke all on public.coaching_items from anon;
grant select, update on public.coaching_items to authenticated;

-- Behaviors behind the score, counted over any window (same rules as the scorecard).
create or replace function public.coaching_behavior_counts(p_start timestamptz, p_end timestamptz)
returns table (driver_id text, category text, behavior text, event_count bigint, points numeric)
language sql
stable
security definer
set search_path = public
set work_mem = '64MB'
as $$
  with params as (
    select max(value) filter (where name = 'speeding_episode_gap_minutes') as gap_min from scoring_parameters
  ),
  sev as (
    select dsi.driver_id, dsi.id, dsi.start_time,
      coalesce(dsi.end_time, dsi.start_time) as end_time,
      case when dsi.over_mph >= 15 then 3 when dsi.over_mph >= 10 then 2 else 1 end as sev_rank,
      coalesce(inf.points, 0) as w
    from (select d.*, (d.max_speed_kmh - d.posted_speed_limit_kmh) * 0.621371 as over_mph from driver_speeding_intervals d) dsi
    left join accountability_infraction_patterns p on p.match_type = 'speeding_severity'
      and p.match_value = (case when dsi.over_mph >= 15 then 'severe' when dsi.over_mph >= 10 then 'heavy' when dsi.over_mph >= 6 then 'moderate' end)
    left join accountability_infractions inf on inf.id = p.infraction_id and inf.counts_toward_score
    where dsi.driver_id is not null
      and dsi.start_time >= p_start and dsi.start_time <= p_end
      and dsi.max_speed_kmh * 0.621371 <= 85
      and not dsi.is_dismissed
      and dsi.over_mph >= 6
  ),
  flagged as (
    select s.*,
      case
        when max(s.end_time) over w is null then 1
        when s.start_time - max(s.end_time) over w > make_interval(secs => (select gap_min from params) * 60) then 1
        else 0
      end as new_ep
    from sev s
    window w as (partition by s.driver_id order by s.start_time, s.id rows between unbounded preceding and 1 preceding)
  ),
  eps as (
    select n.driver_id, n.ep, max(n.sev_rank) as sev_rank, max(n.w) as w
    from (select f.*, sum(f.new_ep) over (partition by f.driver_id order by f.start_time, f.id) as ep from flagged f) n
    group by n.driver_id, n.ep
  ),
  speeding as (
    select e.driver_id, 'Speeding'::text as category,
      case e.sev_rank when 3 then 'Speeding 15+ mph over' when 2 then 'Speeding 10-15 mph over' else 'Speeding 6-10 mph over' end as behavior,
      count(*)::bigint as event_count, coalesce(sum(e.w), 0)::numeric as points
    from eps e group by e.driver_id, e.sev_rank
  ),
  light as (
    select l.driver_id, 'Speeding'::text as category, 'Light speeding (1-6 mph over)'::text as behavior,
      sum(l.event_count)::bigint as event_count, 0::numeric as points
    from driver_light_speeding_daily l
    where l.driver_id is not null and l.day >= p_start::date and l.day <= p_end::date
    group by l.driver_id
    having sum(l.event_count) > 0
  ),
  safety as (
    select dse.driver_id, 'Safety events'::text as category, (label_elem ->> 'name')::text as behavior,
      count(distinct dse.id)::bigint as event_count, coalesce(sum(inf.points), 0)::numeric as points
    from driver_safety_events dse
    cross join lateral jsonb_array_elements(dse.behavior_labels) as label_elem
    join accountability_infraction_patterns p on p.match_type = 'safety_label' and (label_elem ->> 'name') ilike p.match_value
    join accountability_infractions inf on inf.id = p.infraction_id and inf.counts_toward_score
    where dse.driver_id is not null
      and dse.event_time >= p_start and dse.event_time <= p_end
      and lower(coalesce(dse.coaching_state, '')) <> 'dismissed'
    group by dse.driver_id, (label_elem ->> 'name')
  ),
  hos as (
    select dhv.driver_id, 'HOS'::text as category, inf.name::text as behavior,
      count(*)::bigint as event_count, coalesce(sum(inf.points), 0)::numeric as points
    from driver_hos_violations dhv
    join accountability_infraction_patterns p on p.match_type = 'hos_description' and dhv.description ilike p.match_value
    join accountability_infractions inf on inf.id = p.infraction_id and inf.counts_toward_score
    where dhv.driver_id is not null
      and dhv.violation_start_time >= p_start and dhv.violation_start_time <= p_end
    group by dhv.driver_id, inf.name
  ),
  manual as (
    select di.driver_id, 'Logged infractions'::text as category, inf.name::text as behavior,
      count(*)::bigint as event_count, coalesce(sum(inf.points), 0)::numeric as points
    from driver_incidents di
    join accountability_infractions inf on inf.id = di.infraction_id and inf.counts_toward_score
    where not exists (select 1 from accountability_infraction_patterns p where p.infraction_id = inf.id)
      and inf.name <> 'Missing DVIR'
      and di.driver_id is not null
      and di.event_date >= p_start::date and di.event_date <= p_end::date
      and di.event_date >= (current_date - make_interval(days => inf.rollover_days))
    group by di.driver_id, inf.name
  ),
  dvir as (
    select md.driver_id, 'Missing DVIRs'::text as category, 'Missing pre-trip DVIR'::text as behavior,
      count(*)::bigint as event_count, (count(*) * max(inf.points))::numeric as points
    from missing_dvirs md
    join accountability_infractions inf on inf.name = 'Missing DVIR' and inf.counts_toward_score
    where md.driver_id is not null and md.trip_start_time >= p_start and md.trip_start_time <= p_end
    group by md.driver_id
  )
  select * from speeding
  union all select * from light
  union all select * from safety
  union all select * from hos
  union all select * from manual
  union all select * from dvir;
$$;
revoke all on function public.coaching_behavior_counts(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.coaching_behavior_counts(timestamptz, timestamptz) to service_role;

-- Build this week's recap. Admins can regenerate from the app; the Monday job calls it with no user.
-- Regenerating the same week refreshes scores and behaviors but never touches status or notes.
create or replace function public.generate_coaching_recap(p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
set work_mem = '64MB'
set statement_timeout = '180s'
as $$
declare
  v_week date := (date_trunc('week', now() at time zone 'America/New_York'))::date;
  v_count integer;
begin
  if auth.uid() is not null and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Only admins can generate the coaching recap';
  end if;
  if not p_force and exists (select 1 from public.coaching_items where week_start = v_week) then
    return jsonb_build_object('week_start', v_week, 'skipped', 'already generated this week');
  end if;

  with cur as (
    select * from public.driver_safety_scorecard_range(now() - interval '60 days', now())
    where overall_score is not null and overall_score < 80
  ),
  prev as (
    select driver_id, overall_score from public.driver_safety_scorecard_range(now() - interval '67 days', now() - interval '7 days')
  ),
  c60 as (select * from public.coaching_behavior_counts(now() - interval '60 days', now())),
  cw  as (select * from public.coaching_behavior_counts(now() - interval '7 days', now())),
  cp  as (select * from public.coaching_behavior_counts(now() - interval '14 days', now() - interval '7 days')),
  beh as (
    select c60.driver_id, c60.category, c60.behavior,
      c60.event_count as n60, coalesce(cw.event_count, 0) as nw, coalesce(cp.event_count, 0) as np, c60.points,
      row_number() over (
        partition by c60.driver_id
        order by
          case when c60.category = 'Speeding' then 100 - cur.speeding_score
               when c60.category = 'Safety events' then 100 - cur.safety_score
               else 100 - cur.hos_score end desc,
          c60.points desc, c60.event_count desc, c60.behavior
      ) as rn
    from c60
    join cur on cur.driver_id = c60.driver_id
    left join cw on cw.driver_id = c60.driver_id and cw.category = c60.category and cw.behavior = c60.behavior
    left join cp on cp.driver_id = c60.driver_id and cp.category = c60.category and cp.behavior = c60.behavior
  ),
  focus as (
    select b.driver_id,
      jsonb_agg(jsonb_build_object(
        'category', b.category, 'behavior', b.behavior,
        'count_60d', b.n60, 'count_week', b.nw, 'count_prior_week', b.np,
        'is_new', (b.nw > 0 and b.np = 0), 'points', round(b.points, 2)
      ) order by b.rn) filter (where b.rn <= 8) as items,
      coalesce(sum(b.n60) filter (where b.category = 'Missing DVIRs'), 0)::integer as dvirs
    from beh b group by b.driver_id
  ),
  ranked as (
    select cur.*, row_number() over (order by cur.overall_score asc, cur.driver_name) as rk from cur
  ),
  ins as (
    insert into public.coaching_items
      (week_start, driver_id, driver_name, rank, overall_score, prior_score, speeding_score, safety_score, hos_score,
       missing_dvirs_60d, weeks_on_list, focus, prior_status, prior_notes)
    select v_week, r.driver_id, r.driver_name, r.rk, round(r.overall_score, 1), round(pv.overall_score, 1),
      round(r.speeding_score, 1), round(r.safety_score, 1), round(r.hos_score, 1),
      coalesce(f.dvirs, 0), coalesce(lw.weeks_on_list, 0) + 1, coalesce(f.items, '[]'::jsonb),
      lw.status, lw.notes
    from ranked r
    left join prev pv on pv.driver_id = r.driver_id
    left join focus f on f.driver_id = r.driver_id
    left join public.coaching_items lw on lw.week_start = v_week - 7 and lw.driver_id = r.driver_id
    on conflict (week_start, driver_id) do update set
      driver_name = excluded.driver_name, rank = excluded.rank, overall_score = excluded.overall_score,
      prior_score = excluded.prior_score, speeding_score = excluded.speeding_score, safety_score = excluded.safety_score,
      hos_score = excluded.hos_score, missing_dvirs_60d = excluded.missing_dvirs_60d,
      weeks_on_list = excluded.weeks_on_list, focus = excluded.focus,
      prior_status = excluded.prior_status, prior_notes = excluded.prior_notes
    returning 1
  )
  select count(*) into v_count from ins;

  -- Drivers who climbed back to 80+ on a forced re-run drop off unless someone already acted on them.
  delete from public.coaching_items ci
  where ci.week_start = v_week and ci.status = 'open' and ci.notes is null
    and not exists (
      select 1 from public.driver_safety_scorecard_range(now() - interval '60 days', now()) s
      where s.driver_id = ci.driver_id and s.overall_score is not null and s.overall_score < 80
    );

  return jsonb_build_object('week_start', v_week, 'drivers_under_80', v_count);
end;
$$;
revoke all on function public.generate_coaching_recap(boolean) from public, anon;
grant execute on function public.generate_coaching_recap(boolean) to authenticated, service_role;

-- Monday 8:00 AM Eastern. pg_cron runs in UTC, so it fires at 12:00 and 13:00 UTC on Mondays and the function
-- only proceeds in the 8 o'clock hour Eastern (12:00 UTC in summer, 13:00 UTC in winter), once per week.
create or replace function public.run_weekly_coaching_recap()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  et timestamp := now() at time zone 'America/New_York';
begin
  if extract(dow from et) <> 1 or extract(hour from et) <> 8 then
    return jsonb_build_object('skipped', 'not Monday 8 AM Eastern');
  end if;
  return public.generate_coaching_recap(false);
end;
$$;
revoke all on function public.run_weekly_coaching_recap() from public, anon, authenticated;
grant execute on function public.run_weekly_coaching_recap() to service_role;

select cron.unschedule('coaching-weekly-recap') where exists (select 1 from cron.job where jobname = 'coaching-weekly-recap');
select cron.schedule('coaching-weekly-recap', '0 12,13 * * 1', $cron$select public.run_weekly_coaching_recap();$cron$);
