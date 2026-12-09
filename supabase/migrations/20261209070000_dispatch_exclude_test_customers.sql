-- Dispatch: leave test/dummy customers (e.g. 'ABC Supply-Test') out of every dispatch view.
-- Matches the whole word 'test' in the customer name. Everything else is unchanged from 20261209030000.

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
  and coalesce(l.customer_name, '') !~* '(^|[^a-z])test([^a-z]|$)'
  and public.dispatch_can_view();

revoke all on public.dispatch_load_facts_v from anon;
grant select on public.dispatch_load_facts_v to authenticated;

