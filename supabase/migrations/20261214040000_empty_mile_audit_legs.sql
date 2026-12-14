-- Empty-mile audit, part 4: audit EVERY EMPTY LEG against the truck's odometer.
-- Finding (week of Nov 30): Alvys EmptyMileage is right for short moves but far too low on long repositioning legs (e.g. Lexington -> St. Marys:
-- odometer 1,162 mi vs 41 empty miles in Alvys; Jacksonville -> Carol Stream: 1,188 vs 52). And Samsara's fuel-energy report overstates a week's
-- miles by 6-32% against the odometer and raw GPS (which agree within 2%), so the weekly total now uses the ODOMETER.
-- A leg = from a trip's delivery to the truck's next pickup. actual_miles = odometer(pickup) - odometer(delivery) (nearest reading within 45 min).
-- difference = actual - alvys_empty (positive: the truck drove more empty miles than Alvys pays). Not every driven mile is payable (home time,
-- personal conveyance, shop runs) -- payroll decides; this shows the miles and the route.
-- BACK OUT: drop table empty_mile_audit_legs; alter table empty_mile_audit_lines drop column odometer_miles, drop column actual_empty, drop column alvys_empty_legs, drop column legs_count, drop column other_miles;
alter table public.empty_mile_audit_lines
  add column if not exists odometer_miles numeric,
  add column if not exists actual_empty numeric,
  add column if not exists alvys_empty_legs numeric,
  add column if not exists legs_count int not null default 0,
  add column if not exists other_miles numeric;

create table if not exists public.empty_mile_audit_legs (
  id            uuid primary key default gen_random_uuid(),
  week_start    date not null,
  truck_alvys_id text not null,
  unit_number   text,
  after_load    text,
  next_load     text,
  delivered_in  text,
  pickup_in     text,
  delivered_at  timestamptz,
  picked_up_at  timestamptz,
  gap_hours     numeric,
  actual_miles  numeric,
  alvys_empty   numeric,
  difference    numeric generated always as (actual_miles - alvys_empty) stored,
  flag          boolean not null default false,
  generated_at  timestamptz not null default now(),
  unique (week_start, truck_alvys_id, next_load)
);
create index if not exists emal_legs_idx on public.empty_mile_audit_legs (week_start desc, truck_alvys_id);
alter table public.empty_mile_audit_legs enable row level security;
drop policy if exists emalg_select on public.empty_mile_audit_legs;
create policy emalg_select on public.empty_mile_audit_legs for select using (public.can_see_page('payrollAudit'));
revoke all on public.empty_mile_audit_legs from anon;
revoke insert, update, delete on public.empty_mile_audit_legs from authenticated;
grant select on public.empty_mile_audit_legs to authenticated;
