-- Dispatch pressure / board-cleanup: ignore stale loads and merge city-name case variants.
--  * dispatch_rules.stale_open_load_days (ASSUMPTION, 14): a load still Open/Covered/Dispatched with a
--    pickup time more than this many days in the past is almost certainly a dead record, not demand or
--    scorecard risk -- it is left out of both views instead of inflating today's numbers.
--  * Market names are normalised (Croswell / CROSWELL are one market).
-- Everything else is unchanged from 20261209030000.

insert into public.dispatch_rules (key, category, label, value_num, unit, note, confirmed, sort_order) values
  ('stale_open_load_days', 'constant', 'Ignore loads older than', 14, 'days past pickup', 'ASSUMPTION added by the build: an unpicked load this far past its pickup time is treated as a stale record', false, 175)
on conflict (key) do nothing;

create or replace view public.dispatch_market_pressure_v as
with p as (
  select
    (select value_num from public.dispatch_rules where key = 'market_radius_miles')            as radius,
    (select value_num from public.dispatch_rules where key = 'planning_window_days')           as win_days,
    (select value_num from public.dispatch_rules where key = 'scorecard_grace_business_days')  as grace,
    (select value_num from public.dispatch_rules where key = 'stale_open_load_days')           as stale_days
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
         (select value_num from public.dispatch_rules where key = 'planning_window_days') as win_days,
         (select value_num from public.dispatch_rules where key = 'stale_open_load_days') as stale_days
), today as (
  select (now() at time zone 'America/New_York')::date as d
), loads as (
  select f.* from public.dispatch_load_facts_v f
  where f.pickup_at < now() + (select win_days from p) * interval '1 day'
    and f.pickup_at >= now() - (select stale_days from p) * interval '1 day'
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
