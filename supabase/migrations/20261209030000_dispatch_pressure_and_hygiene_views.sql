-- Dispatch > Pressure and Dispatch > Board cleanup (reference logic: clg-market-pressure and
-- clg-load-hygiene skills). Read-only decision support; same dispatch_can_view() gating as
-- dispatch_driver_capacity_v. Nothing here writes to Alvys or contacts anyone.
--
-- Pressure: for each market and day in the planning window,
--   need = Open (uncovered) loads picking up there that day
--   have = drivers projected empty within the supply radius by end of day (from
--          dispatch_driver_capacity_v), minus the drivers already needed by earlier days
--   gap  = max(need - have, 0);   heat = gap x urgency (3 past LBT inside the scorecard window,
--          2 pickup today/tomorrow, 1 later)
-- Watch-list markets always show; any other pickup city only when it has a gap. Drivers with no hours
-- clock can't be projected and are not counted as supply. Markets are "origin city (+ state)" for
-- demand and radius for supply -- the spec lists the market definition as an open decision.
-- Covered inbounds are not added separately: the drivers on them are already counted through their
-- empty points, so adding them again would double count.
--
-- Board cleanup checks built here: scorecard risk, unconfirmed :01 times, missing (23:59)
-- appointments, stacked loads. Not built yet (no data source yet): Save-LBT proposals beyond
-- original_lbt, proposed open->covered time changes, split check-call gaps, facility watch-outs.
--
-- BACK OUT: drop view dispatch_board_hygiene_v, dispatch_market_pressure_v, dispatch_load_facts_v;
--           drop function dispatch_business_days_between(date, date); drop table dispatch_markets;

create table if not exists public.dispatch_markets (
  name  text primary key,
  city  text not null,
  state text not null,
  lat   numeric not null,
  lng   numeric not null,
  watch boolean not null default true,
  note  text
);

alter table public.dispatch_markets enable row level security;
drop policy if exists dispatch_markets_select on public.dispatch_markets;
create policy dispatch_markets_select on public.dispatch_markets for select using (public.dispatch_can_view());
drop policy if exists dispatch_markets_write on public.dispatch_markets;
create policy dispatch_markets_write on public.dispatch_markets for all
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

insert into public.dispatch_markets (name, city, state, lat, lng, watch, note) values
  ('Louisville',   'Louisville',   'KY', 38.2527, -85.7585, true, 'Watch list'),
  ('Lexington',    'Lexington',    'KY', 38.0406, -84.5037, true, 'Watch list (Pfister)'),
  ('Crossville',   'Crossville',   'TN', 35.9487, -85.0269, true, 'Watch list (Geodis)'),
  ('McDonough',    'McDonough',    'GA', 33.4473, -84.1469, true, 'Watch list'),
  ('Palatka',      'Palatka',      'FL', 29.6486, -81.6376, true, 'Watch list'),
  ('Jax outbound', 'Jacksonville', 'FL', 30.3322, -81.6557, true, 'Watch list')
on conflict (name) do nothing;

create or replace function public.dispatch_business_days_between(d_from date, d_to date)
returns integer
language sql
immutable
as $$
  select count(*)::int
  from generate_series(d_from + 1, d_to, interval '1 day') g
  where extract(isodow from g) < 6;
$$;

-- One row per live load with its first pickup / last delivery stop facts.
create or replace view public.dispatch_load_facts_v as
select
  l.load_number, l.customer_name, l.status, l.loaded_miles,
  l.scheduled_pickup_at as pickup_at,
  coalesce(l.delivery_appointment_at, l.scheduled_delivery_at) as delivery_at,
  l.picked_up_at, l.original_lbt,
  coalesce(l.original_lbt, l.scheduled_pickup_at) as lbt,
  pu.city as pickup_city, pu.state as pickup_state, pu.lat as pickup_lat, pu.lng as pickup_lng,
  de.city as delivery_city, de.state as delivery_state, de.lat as delivery_lat, de.lng as delivery_lng,
  de.win_begin as delivery_window_begin, de.win_end as delivery_window_end,
  pu.win_begin as pickup_window_begin, pu.win_end as pickup_window_end,
  t.driver_id, d.name as driver_name
from public.alvys_loads l
left join lateral (
  select s -> 'Address' ->> 'City' as city, s -> 'Address' ->> 'State' as state,
         nullif(s -> 'Coordinates' ->> 'Latitude', '')::numeric as lat,
         nullif(s -> 'Coordinates' ->> 'Longitude', '')::numeric as lng,
         nullif(s -> 'StopWindow' ->> 'Begin', '')::timestamptz as win_begin,
         nullif(s -> 'StopWindow' ->> 'End', '')::timestamptz as win_end
  from jsonb_array_elements(l.stops) with ordinality e(s, ord)
  where s ->> 'StopType' = 'Pickup' order by ord asc limit 1
) pu on true
left join lateral (
  select s -> 'Address' ->> 'City' as city, s -> 'Address' ->> 'State' as state,
         nullif(s -> 'Coordinates' ->> 'Latitude', '')::numeric as lat,
         nullif(s -> 'Coordinates' ->> 'Longitude', '')::numeric as lng,
         nullif(s -> 'StopWindow' ->> 'Begin', '')::timestamptz as win_begin,
         nullif(s -> 'StopWindow' ->> 'End', '')::timestamptz as win_end
  from jsonb_array_elements(l.stops) with ordinality e(s, ord)
  where s ->> 'StopType' = 'Delivery' order by ord desc limit 1
) de on true
left join lateral (
  select dat.driver_id from public.driver_active_trips dat where dat.load_number = l.load_number limit 1
) t on true
left join public.drivers d on d.id = t.driver_id
where l.status in ('Open', 'Covered', 'Dispatched', 'Queued', 'Reserved')
  and l.synced_at >= now() - interval '3 hours'
  and public.dispatch_can_view();

revoke all on public.dispatch_load_facts_v from anon;
grant select on public.dispatch_load_facts_v to authenticated;

create or replace view public.dispatch_market_pressure_v as
with p as (
  select
    (select value_num from public.dispatch_rules where key = 'market_radius_miles')            as radius,
    (select value_num from public.dispatch_rules where key = 'planning_window_days')           as win_days,
    (select value_num from public.dispatch_rules where key = 'scorecard_grace_business_days')  as grace
), today as (
  select (now() at time zone 'America/New_York')::date as d
), demand_loads as (
  select f.*,
    greatest(((f.pickup_at at time zone 'America/New_York')::date), (select d from today)) as day,
    (f.lbt < now() and f.picked_up_at is null) as past_lbt,
    public.dispatch_business_days_between((f.lbt at time zone 'America/New_York')::date, (select d from today)) as bd_past
  from public.dispatch_load_facts_v f
  where f.status = 'Open' and f.pickup_at is not null and f.pickup_city is not null
    and f.pickup_at < now() + (select win_days from p) * interval '1 day'
), market_demand as (
  select
    coalesce(m.name, dl.pickup_city || ', ' || dl.pickup_state) as market,
    coalesce(m.watch, false) as is_watch,
    coalesce(m.lat, avg(dl.pickup_lat)) as lat, coalesce(m.lng, avg(dl.pickup_lng)) as lng,
    dl.day,
    count(*) as need,
    min(dl.lbt) as oldest_lbt,
    bool_or(dl.past_lbt and dl.bd_past <= (select grace from p)) as scorecard_risk,
    max(case when dl.past_lbt and dl.bd_past <= (select grace from p) then 3
             when dl.day <= (select d from today) + 1 then 2 else 1 end) as urgency,
    array_agg(dl.load_number order by dl.pickup_at) as load_numbers
  from demand_loads dl
  left join public.dispatch_markets m
    on lower(m.city) = lower(dl.pickup_city) and upper(m.state) = upper(dl.pickup_state)
  group by 1, 2, m.lat, m.lng, m.name, dl.day
), supply as (
  select md.market, md.day,
    (select count(*) from public.dispatch_driver_capacity_v c
      where c.tier <> 'Unknown' and c.empty_lat is not null
        and c.empty_time < (md.day + 1)::timestamp at time zone 'America/New_York'
        and 3958.8 * 2 * asin(sqrt(least(1,
              power(sin(radians(c.empty_lat - md.lat) / 2), 2)
              + cos(radians(md.lat)) * cos(radians(c.empty_lat)) * power(sin(radians(c.empty_lng - md.lng) / 2), 2))))
            <= (select radius from p)
    ) as supply_by_eod
  from market_demand md
), merged as (
  select md.*, s.supply_by_eod,
    sum(md.need) over (partition by md.market order by md.day rows between unbounded preceding and 1 preceding) as need_before
  from market_demand md join supply s on s.market = md.market and s.day = md.day
)
select
  mg.market, mg.is_watch, mg.day, mg.need,
  greatest(mg.supply_by_eod - coalesce(mg.need_before, 0), 0)::int as have,
  greatest(mg.need - greatest(mg.supply_by_eod - coalesce(mg.need_before, 0), 0), 0)::int as gap,
  (greatest(mg.need - greatest(mg.supply_by_eod - coalesce(mg.need_before, 0), 0), 0) * mg.urgency)::int as heat,
  mg.urgency, mg.oldest_lbt, mg.scorecard_risk, mg.load_numbers
from merged mg
where public.dispatch_can_view()
  and (mg.is_watch or mg.need > greatest(mg.supply_by_eod - coalesce(mg.need_before, 0), 0));

revoke all on public.dispatch_market_pressure_v from anon;
grant select on public.dispatch_market_pressure_v to authenticated;

create or replace view public.dispatch_board_hygiene_v as
with p as (
  select (select value_num from public.dispatch_rules where key = 'scorecard_grace_business_days') as grace,
         (select value_num from public.dispatch_rules where key = 'planning_window_days') as win_days
), today as (
  select (now() at time zone 'America/New_York')::date as d
), loads as (
  select f.* from public.dispatch_load_facts_v f
  where f.pickup_at < now() + (select win_days from p) * interval '1 day'
    and f.status in ('Open', 'Covered', 'Dispatched')
), scorecard as (
  select 'scorecard_risk'::text as issue_type, 1 as sort_order, l.load_number, l.customer_name, l.status, l.driver_name,
    l.pickup_at as at_time, l.original_lbt, l.lbt,
    (select grace from p)::int - public.dispatch_business_days_between((l.lbt at time zone 'America/New_York')::date, (select d from today)) as days_left,
    case
      when (select grace from p) - public.dispatch_business_days_between((l.lbt at time zone 'America/New_York')::date, (select d from today)) < 0 then 'On scorecard'
      else 'Scorecard: ' || ((select grace from p)::int - public.dispatch_business_days_between((l.lbt at time zone 'America/New_York')::date, (select d from today))) || ' day(s) left'
    end as detail,
    'Pick up or move the load -- every business day past original LBT counts against the customer scorecard' as suggestion
  from loads l
  where l.lbt < now() and l.picked_up_at is null
    and (select grace from p) - public.dispatch_business_days_between((l.lbt at time zone 'America/New_York')::date, (select d from today)) <= 1
), time01 as (
  select 'unconfirmed_01'::text, 4, l.load_number, l.customer_name, l.status, l.driver_name, x.t, l.original_lbt, l.lbt, null::int,
    x.which || ' time ends in :01 (' || to_char(x.t at time zone 'America/New_York', 'Dy Mon DD HH24:MI') || ') -- an ideal time, not confirmed',
    'Confirm the time with the facility, then clear the "Review - ideal time" tag'
  from loads l
  cross join lateral (values ('Pickup', l.pickup_at), ('Delivery', l.delivery_at)) as x(which, t)
  where x.t is not null and extract(minute from (x.t at time zone 'America/New_York')) = 1
), noappt as (
  select 'missing_appointment'::text, 3, l.load_number, l.customer_name, l.status, l.driver_name, l.delivery_at, l.original_lbt, l.lbt, null::int,
    'Delivery at 23:59 (' || to_char(l.delivery_at at time zone 'America/New_York', 'Dy Mon DD') || ') -- no appointment set yet',
    case when l.customer_name ilike '%dollar tree%'
         then 'Task for Kayla (C3) with the preferred time'
         else 'Task for the scheduler with a time based on driver ETA and facility hours' end
  from loads l
  where l.delivery_at is not null
    and (l.delivery_at at time zone 'America/New_York')::time >= time '23:59'
    and (l.delivery_at at time zone 'America/New_York')::time < time '24:00'
), stacked as (
  select 'stacked_load'::text, 5, b.load_number, b.customer_name, b.status, b.driver_name, b.pickup_at, b.original_lbt, b.lbt, null::int,
    'Inbound load ' || a.load_number || ' delivers ' || to_char(a.delivery_window_begin at time zone 'America/New_York', 'HH24:MI') || '-' ||
      to_char(a.delivery_window_end at time zone 'America/New_York', 'HH24:MI') || ' while this pickup opens ' ||
      to_char(b.pickup_window_begin at time zone 'America/New_York', 'HH24:MI') || '-' || to_char(b.pickup_window_end at time zone 'America/New_York', 'HH24:MI') ||
      ' (' || coalesce(b.driver_name, 'same driver') || ')',
    'Check the driver can make both windows'
  from loads a
  join loads b on b.driver_id = a.driver_id and b.load_number <> a.load_number and a.driver_id is not null
  where a.delivery_window_begin is not null and a.delivery_window_end is not null
    and b.pickup_window_begin is not null and b.pickup_window_end is not null
    and a.delivery_window_begin < b.pickup_window_end
    and b.pickup_window_begin < a.delivery_window_end
    and (a.delivery_at is null or b.pickup_at >= a.delivery_at - interval '12 hours')
    and b.pickup_at > a.pickup_at
)
select * from (
  select * from scorecard union all select * from time01 union all select * from noappt union all select * from stacked
) i (issue_type, sort_order, load_number, customer_name, status, driver_name, at_time, original_lbt, lbt, days_left, detail, suggestion)
where public.dispatch_can_view();

revoke all on public.dispatch_board_hygiene_v from anon;
grant select on public.dispatch_board_hygiene_v to authenticated;
