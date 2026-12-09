-- Dispatch: fleets. Darrell Rushton is the only driver in the "flatbed" fleet and only runs Hosford freight
-- (KBX Logistics loads picking up in Hosford, FL), so:
--   * a flatbed-fleet driver is only ever planned onto flatbed freight, and van drivers are never planned onto it
--     (enforced by the Chains builder);
--   * flatbed freight is not "need" for the van fleet and flatbed drivers are not "have" for it (Pressure);
--   * Hosford loads are not offered as re-plannable van freight.
-- Both lists live in the Rules screen (editable by admins): fleet.flatbed_names (driver fleet names, comma
-- separated) and fleet.flatbed_pickups ("City, ST" pickup places, separated by semicolons).
--
-- BACK OUT: re-create dispatch_market_pressure_v from 20261209080000, drop the two functions, delete the rules.

insert into public.dispatch_rules (key, category, label, value_num, value_text, unit, note, confirmed, sort_order) values
  ('fleet.flatbed_names', 'convention', 'Flatbed fleet names', null, 'flatbed', 'driver fleet name(s), comma separated', 'Drivers in these Alvys fleets only run flatbed freight and are never planned onto van freight', true, 420),
  ('fleet.flatbed_pickups', 'convention', 'Flatbed freight pickup places', null, 'Hosford, FL', '"City, ST" places, separated by ;', 'Loads picking up here are flatbed freight (Hosford freight): only flatbed-fleet drivers run them, van drivers never do', true, 421)
on conflict (key) do nothing;

create or replace function public.dispatch_is_flatbed_driver(p_fleet text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_fleet is not null and exists (
    select 1 from public.dispatch_rules r, unnest(string_to_array(r.value_text, ',')) n
    where r.key = 'fleet.flatbed_names' and lower(btrim(n)) = lower(btrim(p_fleet))
  );
$$;

create or replace function public.dispatch_is_flatbed_load(p_city text, p_state text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_city is not null and exists (
    select 1 from public.dispatch_rules r, unnest(string_to_array(r.value_text, ';')) place
    where r.key = 'fleet.flatbed_pickups'
      and lower(btrim(place)) = lower(btrim(p_city)) || ', ' || lower(btrim(coalesce(p_state, '')))
  );
$$;
revoke all on function public.dispatch_is_flatbed_driver(text), public.dispatch_is_flatbed_load(text, text) from public, anon;
grant execute on function public.dispatch_is_flatbed_driver(text), public.dispatch_is_flatbed_load(text, text) to authenticated, service_role;

create or replace view public.dispatch_market_pressure_v as
with p as (
  select
    (select value_num from public.dispatch_rules where key = 'market_radius_miles')            as radius,
    (select value_num from public.dispatch_rules where key = 'planning_window_days')           as win_days,
    (select value_num from public.dispatch_rules where key = 'scorecard_grace_business_days')  as grace,
    (select value_num from public.dispatch_rules where key = 'stale_open_load_days')           as stale_days
), today as (
  select (now() at time zone 'America/New_York')::date as d
), drv as materialized (
  select c.empty_lat, c.empty_lng, c.empty_time
  from public.dispatch_driver_capacity_v c
  where c.tier <> 'Unknown' and c.empty_lat is not null
    and not public.dispatch_is_flatbed_driver(c.fleet_name)
), demand_loads as (
  select f.*,
    greatest(((f.pickup_at at time zone 'America/New_York')::date), (select d from today)) as day,
    (f.lbt < now() and f.picked_up_at is null) as past_lbt,
    public.dispatch_business_days_between((f.lbt at time zone 'America/New_York')::date, (select d from today)) as bd_past
  from public.dispatch_load_facts_v f
  where f.status = 'Open' and f.pickup_at is not null and f.pickup_city is not null
    and not public.dispatch_is_flatbed_load(f.pickup_city, f.pickup_state)
    and f.pickup_at < now() + (select win_days from p) * interval '1 day'
    and f.pickup_at >= now() - (select stale_days from p) * interval '1 day'
), market_demand as (
  select
    coalesce(m.name, initcap(lower(dl.pickup_city)) || ', ' || upper(dl.pickup_state)) as market,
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
), replan as (
  select
    coalesce(m.name, initcap(lower(f.pickup_city)) || ', ' || upper(f.pickup_state)) as market,
    greatest(((f.pickup_at at time zone 'America/New_York')::date), (select d from today)) as day,
    count(*) filter (where f.status <> 'Dispatched') as covered_n,
    count(*) filter (where f.status = 'Dispatched') as dispatched_n
  from public.dispatch_load_facts_v f
  left join public.dispatch_markets m
    on lower(m.city) = lower(f.pickup_city) and upper(m.state) = upper(f.pickup_state)
  where f.status in ('Covered', 'Dispatched', 'Queued', 'Reserved')
    and not public.dispatch_is_flatbed_load(f.pickup_city, f.pickup_state)
    and f.picked_up_at is null and f.pickup_at is not null and f.pickup_city is not null
    and f.pickup_at < now() + (select win_days from p) * interval '1 day'
    and f.pickup_at >= now() - (select stale_days from p) * interval '1 day'
  group by 1, 2
), supply as (
  select md.market, md.day,
    (select count(*) from drv c
      where c.empty_time < (md.day + 1)::timestamp at time zone 'America/New_York'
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
  mg.urgency, mg.oldest_lbt, mg.scorecard_risk, mg.load_numbers,
  coalesce(r.covered_n, 0)::int as covered_replannable,
  coalesce(r.dispatched_n, 0)::int as dispatched_replannable
from merged mg
left join replan r on r.market = mg.market and r.day = mg.day
where public.dispatch_can_view()
  and (mg.is_watch or mg.need > greatest(mg.supply_by_eod - coalesce(mg.need_before, 0), 0));

revoke all on public.dispatch_market_pressure_v from anon;
grant select on public.dispatch_market_pressure_v to authenticated;
