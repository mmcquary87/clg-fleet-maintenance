-- CLG OS shows CLG Transportation freight only. Freight that belongs to Capital Logistics Group (CapLog) --
-- e.g. Indiana Sugars, a CapLog customer -- sits in the same Alvys account, but CLG has no liability to move
-- it, so it must not appear in dispatch (drivers' next loads, pressure, board cleanup, chains) or in the
-- planning-agent load views.
--
-- excluded_customers is the list (matched on exact customer name, case-insensitive). Admins edit it; add a
-- customer here and it disappears from those views immediately, remove it and it comes back. Nothing is deleted
-- from alvys_loads. NOT applied to: dispatch_driver_capacity_v (a CLG driver hauling such a load is still real
-- capacity) and the trip-based Operations KPIs (they read Alvys trips directly).
--
-- BACK OUT: re-create the three views without the is_excluded_customer() line (see 20261209090000 for
-- dispatch_load_facts_v and 20261111060000 for the planning views), then drop function is_excluded_customer
-- and table excluded_customers.

create table if not exists public.excluded_customers (
  customer_name text primary key,
  reason        text,
  added_by      text,
  created_at    timestamptz not null default now()
);

alter table public.excluded_customers enable row level security;

drop policy if exists excluded_customers_select on public.excluded_customers;
create policy excluded_customers_select on public.excluded_customers for select using (auth.role() = 'authenticated');

drop policy if exists excluded_customers_admin_write on public.excluded_customers;
create policy excluded_customers_admin_write on public.excluded_customers for all
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

insert into public.excluded_customers (customer_name, reason, added_by) values
  ('Indiana Sugars', 'Capital Logistics Group (CapLog) customer -- CLG has no liability to move this freight', 'build')
on conflict (customer_name) do nothing;

create or replace function public.is_excluded_customer(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_name is not null and exists (
    select 1 from public.excluded_customers e where lower(e.customer_name) = lower(btrim(p_name))
  );
$$;
revoke all on function public.is_excluded_customer(text) from public, anon;
grant execute on function public.is_excluded_customer(text) to authenticated, service_role;

-- Dispatch load facts (feeds Pressure, Board cleanup, Chains)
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
  t.driver_id, d.name as driver_name,
  l.customer_rate_amount, l.linehaul_amount, t.trip_empty_miles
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
  and not public.is_excluded_customer(l.customer_name)
  and public.dispatch_can_view();

-- Planning-agent load views (same role gate as before)
create or replace view public.planning_loads_v as
select
  al.alvys_load_id, al.load_number, al.customer_name, al.status, al.loaded_miles,
  al.linehaul_amount, al.customer_rate_amount, al.stops,
  al.scheduled_pickup_at, al.scheduled_delivery_at, al.pickup_window_end, al.pickup_appointment_at,
  al.delivery_window_end, al.delivery_appointment_at, al.picked_up_at, al.delivered_at, al.synced_at
from public.alvys_loads al
where al.status in ('Open', 'Covered', 'Dispatched', 'In Transit', 'En-Route', 'Queued', 'Reserved')
  and al.synced_at >= now() - interval '3 hours'
  and not public.is_excluded_customer(al.customer_name)
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('planning_agent', 'admin'));

create or replace view public.planning_load_history_v as
select
  al.alvys_load_id, al.load_number, al.customer_name, al.status, al.loaded_miles,
  al.linehaul_amount, al.customer_rate_amount,
  al.scheduled_pickup_at, al.scheduled_delivery_at, al.pickup_window_end, al.pickup_appointment_at,
  al.delivery_window_end, al.delivery_appointment_at, al.picked_up_at, al.delivered_at
from public.alvys_loads al
where al.status in ('Completed', 'Delivered', 'Invoiced', 'Paid', 'Carrier Paid', 'Released-Carrier Paid', 'Financed', 'Trip Completed')
  and al.scheduled_pickup_at >= now() - interval '365 days'
  and not public.is_excluded_customer(al.customer_name)
  and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('planning_agent', 'admin'));
