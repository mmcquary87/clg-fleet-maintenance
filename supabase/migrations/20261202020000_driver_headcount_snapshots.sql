-- Weekly driver headcount snapshots (KPI plan step 1c).
--
-- Alvys gives us no termination date, so retention/turnover can't be reconstructed
-- after the fact. Taking a snapshot of the active roster every week from now on gives
-- an honest headcount-over-time series going forward. Hires before the first
-- snapshot can still be counted from drivers.hired_at.

create table if not exists public.driver_headcount_snapshots (
  snapshot_date date not null,
  driver_type   text not null default '(none)',
  fleet_name    text not null default '(none)',
  active_count  integer not null,
  total_count   integer not null,
  created_at    timestamptz not null default now(),
  primary key (snapshot_date, driver_type, fleet_name)
);

comment on table public.driver_headcount_snapshots is
  'Weekly snapshot of the driver roster (counts by driver_type / fleet). Written by pg_cron job driver-headcount-weekly. Series starts 2026-12-02.';

alter table public.driver_headcount_snapshots enable row level security;

drop policy if exists "driver_headcount_snapshots read" on public.driver_headcount_snapshots;
create policy "driver_headcount_snapshots read" on public.driver_headcount_snapshots
  for select using (auth.role() = 'authenticated');

create or replace function public.snapshot_driver_headcount()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  insert into public.driver_headcount_snapshots (snapshot_date, driver_type, fleet_name, active_count, total_count)
  select current_date,
         coalesce(nullif(driver_type, ''), '(none)'),
         coalesce(nullif(fleet_name, ''), '(none)'),
         count(*) filter (where is_active),
         count(*)
  from public.drivers
  group by 1, 2, 3
  on conflict (snapshot_date, driver_type, fleet_name)
  do update set active_count = excluded.active_count,
                total_count  = excluded.total_count,
                created_at   = now();
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.snapshot_driver_headcount() from public, anon, authenticated;

-- Every Monday 06:00 UTC.
select cron.unschedule('driver-headcount-weekly') where exists (select 1 from cron.job where jobname = 'driver-headcount-weekly');
select cron.schedule('driver-headcount-weekly', '0 6 * * 1', $cron$select public.snapshot_driver_headcount();$cron$);

-- First snapshot now.
select public.snapshot_driver_headcount();
