-- Dispatch > Drivers: each active driver's usable range and flex tier (reference logic: the
-- clg-driver-capacity skill / rank_drivers.py). Read-only decision support.
--
--   hours at empty = hours available - drive hours to the empty point + recap hours
--   usable miles   = hours at empty x 0.9 x 55          (constants come from dispatch_rules)
--   radius         = usable miles / 2
--   tier           = Flex >= 40 hrs at empty, Tight < 15, otherwise Normal
--   Stretch flag   = Normal driver with 30+ hrs at empty, or 10+ recap hrs
--
-- Sources: Samsara hours clock (unit_hos_status.cycle_remaining_minutes, matched through the driver's
-- unit), the driver's current Alvys trip (driver_active_trips + the final delivery stop in
-- alvys_loads.stops for coordinates/ETA) and the truck's GPS (units.current_lat/lng).
-- Gaps are flagged, never guessed: no hours clock -> "Missing hours" and tier Unknown; miles to the
-- empty point are straight-line x road_distance_factor, so they carry "Est. miles".
-- Recap hours are not stored anywhere yet, so they are 0 (the screen says so).
-- Home time: no approved home-time data exists yet (planned_home_time is empty), so on_home_time is
-- false for everyone until that feeds in.
--
-- Access: dispatch_can_view() (dispatcher / operations / admin / planning agent), same gating style
-- as the planning_*_v views. Nothing here writes anywhere.
-- BACK OUT: drop view dispatch_driver_capacity_v;

create or replace view public.dispatch_driver_capacity_v as
with p as (
  select
    (select value_num from public.dispatch_rules where key = 'planning_speed_mph')     as speed,
    (select value_num from public.dispatch_rules where key = 'hours_safety_factor')    as safety,
    (select value_num from public.dispatch_rules where key = 'tier_flex_min_hours')    as flex_min,
    (select value_num from public.dispatch_rules where key = 'tier_tight_max_hours')   as tight_max,
    (select value_num from public.dispatch_rules where key = 'stretch_normal_hours')   as stretch_hrs,
    (select value_num from public.dispatch_rules where key = 'stretch_recap_hours')    as stretch_recap,
    (select value_num from public.dispatch_rules where key = 'road_distance_factor')   as road_factor
), du as (
  select d.id as driver_id, d.name as driver_name, d.driver_type, d.fleet_name,
         coalesce(uct.unit_id, su.unit_id) as unit_id
  from public.drivers d
  left join lateral (
    select t.unit_id from public.unit_current_trip t where t.driver_id = d.id and t.unit_id is not null limit 1
  ) uct on true
  left join lateral (
    select u.id as unit_id
    from public.driver_app_sessions s join public.units u on u.samsara_vehicle_id = s.vehicle_id
    where s.driver_id = d.id limit 1
  ) su on true
  where d.is_active
), cur as (
  select distinct on (t.driver_id)
    t.driver_id, t.load_number, t.status as trip_status, t.delivery_name,
    t.delivery_appointment_at, t.delivery_window_end, t.empty_miles, t.loaded_miles
  from public.driver_active_trips t
  order by t.driver_id, (t.status = 'In Transit') desc, t.pickup_appointment_at nulls last, t.load_number
), base as (
  select
    du.*, u.number as unit_number, u.current_location, u.current_lat, u.current_lng,
    h.duty_status, h.cycle_remaining_minutes, h.drive_remaining_minutes,
    cur.load_number, cur.trip_status, cur.delivery_name, cur.empty_miles, cur.loaded_miles,
    cur.delivery_appointment_at, cur.delivery_window_end,
    dl.lat as dl_lat, dl.lng as dl_lng, dl.eta_live, dl.win_end
  from du
  left join public.units u on u.id = du.unit_id
  left join public.unit_hos_status h on h.unit_id = du.unit_id
  left join cur on cur.driver_id = du.driver_id
  left join lateral (
    select nullif(s -> 'Coordinates' ->> 'Latitude', '')::numeric  as lat,
           nullif(s -> 'Coordinates' ->> 'Longitude', '')::numeric as lng,
           nullif(s -> 'Eta' ->> 'Live', '')::timestamptz           as eta_live,
           nullif(s -> 'StopWindow' ->> 'End', '')::timestamptz     as win_end
    from public.alvys_loads l, jsonb_array_elements(l.stops) with ordinality as e(s, ord)
    where l.load_number = cur.load_number and s ->> 'StopType' = 'Delivery'
    order by ord desc limit 1
  ) dl on cur.load_number is not null
), calc as (
  select b.*,
    case when b.cycle_remaining_minutes is null then null else b.cycle_remaining_minutes / 60.0 end as hours_available,
    case
      when b.current_lat is not null and b.dl_lat is not null then
        3958.8 * 2 * asin(sqrt(least(1,
          power(sin(radians(b.dl_lat - b.current_lat) / 2), 2)
          + cos(radians(b.current_lat)) * cos(radians(b.dl_lat)) * power(sin(radians(b.dl_lng - b.current_lng) / 2), 2))))
        * p.road_factor
      when b.load_number is null then 0
      when b.trip_status = 'In Transit' then null
      else coalesce(b.empty_miles, 0) + coalesce(b.loaded_miles, 0)
    end::numeric as miles_to_empty_raw,
    case when b.load_number is null then now()
         else coalesce(greatest(b.delivery_appointment_at, b.eta_live), b.delivery_appointment_at, b.eta_live, b.delivery_window_end, b.win_end, now())
    end as empty_time
  from base b cross join p
), fin as (
  select c.*,
    coalesce(c.miles_to_empty_raw, 0) as miles_to_empty,
    (c.load_number is not null and (c.miles_to_empty_raw is null or c.current_lat is null or c.dl_lat is null)) as miles_estimated,
    case when c.hours_available is null then null
         else greatest(c.hours_available - coalesce(c.miles_to_empty_raw, 0) / p.speed, 0) end as hours_at_empty
  from calc c cross join p
), tiered as (
  select f.*,
    case when f.hours_at_empty is null then null else f.hours_at_empty * p.safety * p.speed end as usable_miles,
    case
      when f.hours_at_empty is null then 'Unknown'
      when f.hours_at_empty >= p.flex_min then 'Flex'
      when f.hours_at_empty < p.tight_max then 'Tight'
      else 'Normal'
    end as tier
  from fin f cross join p
)
select
  t.driver_id, t.driver_name, t.driver_type, t.fleet_name, t.unit_id, t.unit_number, t.duty_status,
  round(t.hours_available, 1) as hours_available,
  round(t.drive_remaining_minutes / 60.0, 1) as drive_hours_remaining,
  t.current_location, t.current_lat, t.current_lng,
  t.load_number, t.trip_status,
  coalesce(t.delivery_name, t.current_location, 'Unknown') as empty_point,
  case when t.load_number is not null then t.dl_lat else t.current_lat end as empty_lat,
  case when t.load_number is not null then t.dl_lng else t.current_lng end as empty_lng,
  t.empty_time,
  round(t.miles_to_empty) as miles_to_empty,
  round(t.hours_at_empty, 1) as hours_at_empty,
  round(t.usable_miles) as usable_miles,
  round(t.usable_miles / 2) as radius_miles,
  t.tier,
  array_remove(array[
    case when t.hours_available is null then 'Missing hours' end,
    case when t.miles_estimated then 'Est. miles' end,
    case when t.tier = 'Normal' and t.hours_at_empty >= p.stretch_hrs then 'Stretch' end,
    case when t.unit_id is null then 'No truck' end
  ], null) as flags,
  false as on_home_time,
  row_number() over (
    order by case t.tier when 'Flex' then 0 when 'Normal' then 1 when 'Tight' then 2 else 3 end, t.empty_time, t.driver_name
  ) as rank_order
from tiered t cross join p
where public.dispatch_can_view();

revoke all on public.dispatch_driver_capacity_v from anon;
grant select on public.dispatch_driver_capacity_v to authenticated;
