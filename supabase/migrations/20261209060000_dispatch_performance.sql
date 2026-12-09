-- Dispatch views were slow: alvys_loads had no index on load_number, so the Drivers view scanned all
-- ~13,500 loads once per driver (~2.5 s), and the Pressure view re-ran that for every market-day, which
-- timed out. Adds the indexes and makes Pressure compute the driver rows once (materialized CTE).
-- All three dispatch views now run in ~0.1 s combined.

create index if not exists idx_alvys_loads_load_number on public.alvys_loads (load_number);
create index if not exists idx_alvys_loads_status_pickup on public.alvys_loads (status, scheduled_pickup_at);
analyze public.alvys_loads;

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
), demand_loads as (
  select f.*,
    greatest(((f.pickup_at at time zone 'America/New_York')::date), (select d from today)) as day,
    (f.lbt < now() and f.picked_up_at is null) as past_lbt,
    public.dispatch_business_days_between((f.lbt at time zone 'America/New_York')::date, (select d from today)) as bd_past
  from public.dispatch_load_facts_v f
  where f.status = 'Open' and f.pickup_at is not null and f.pickup_city is not null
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
  mg.urgency, mg.oldest_lbt, mg.scorecard_risk, mg.load_numbers
from merged mg
where public.dispatch_can_view()
  and (mg.is_watch or mg.need > greatest(mg.supply_by_eod - coalesce(mg.need_before, 0), 0));

revoke all on public.dispatch_market_pressure_v from anon;
grant select on public.dispatch_market_pressure_v to authenticated;

