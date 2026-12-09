-- CapLog freight: hidden by default, available as CONNECTING loads in Chains.
-- Freight for customers on excluded_customers (Capital Logistics Group customers such as Indiana Sugars) is
-- not CLG's to move, so Pressure, Board cleanup and the Drivers tab never show it. But when Chains looks for a
-- load to connect a driver's moves, it may be used -- only when the planner turns on "Include CapLog connecting
-- loads" on the Chains screen, and the leg is tagged as a CapLog connector.
--
-- dispatch_load_facts_all_v = every candidate load with is_caplog flagged; dispatch_load_facts_v (what every
-- screen already reads) is now that view minus the CapLog loads, with the same columns as before.
--
-- BACK OUT: re-create dispatch_load_facts_v from 20261209100000, drop dispatch_load_facts_all_v, drop column
-- chain_proposal_legs.is_connector.

create or replace view public.dispatch_load_facts_all_v as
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
  t.driver_id, d.name as driver_name,
  l.customer_rate_amount, l.linehaul_amount, t.trip_empty_miles,
  public.is_excluded_customer(l.customer_name) as is_caplog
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
  select dat.driver_id, dat.empty_miles as trip_empty_miles from public.driver_active_trips dat where dat.load_number = l.load_number limit 1
) t on true
left join public.drivers d on d.id = t.driver_id
where l.status in ('Open', 'Covered', 'Dispatched', 'Queued', 'Reserved')
  and l.synced_at >= now() - interval '3 hours'
  and coalesce(l.customer_name, '') !~* '(^|[^a-z])test([^a-z]|$)'
  and public.dispatch_can_view();

revoke all on public.dispatch_load_facts_all_v from anon;
grant select on public.dispatch_load_facts_all_v to authenticated;

create or replace view public.dispatch_load_facts_v as
select
  load_number, customer_name, status, loaded_miles, pickup_at, delivery_at, picked_up_at, original_lbt, lbt,
  pickup_city, pickup_state, pickup_lat, pickup_lng, delivery_city, delivery_state, delivery_lat, delivery_lng,
  delivery_window_begin, delivery_window_end, pickup_window_begin, pickup_window_end,
  driver_id, driver_name, customer_rate_amount, linehaul_amount, trip_empty_miles
from public.dispatch_load_facts_all_v
where not is_caplog;

revoke all on public.dispatch_load_facts_v from anon;
grant select on public.dispatch_load_facts_v to authenticated;

alter table public.chain_proposal_legs add column if not exists is_connector boolean not null default false;
