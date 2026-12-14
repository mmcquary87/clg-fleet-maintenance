-- Daily odometer readings: one end-of-day reading per CLG truck per Eastern date (miles), so a payroll week's miles are
-- reading(Sunday) - reading(the Sunday before) without hunting for a Samsara reading near the week edges (8 of 32 ELD trucks had none
-- in the week of Nov 30). Filled nightly ~11:55 PM ET by the odometer-daily edge function (current odometer from Samsara), with an
-- on-demand backfill from Samsara history. Read-only on Samsara.
-- BACK OUT: select cron.unschedule('odometer-daily'); drop function run_odometer_daily(); drop table unit_odometer_daily;
create table if not exists public.unit_odometer_daily (
  unit_id        uuid not null references public.units(id) on delete cascade,
  reading_date   date not null,                       -- Eastern calendar date of the reading
  odometer_miles numeric not null,
  source         text not null default 'snapshot' check (source in ('snapshot', 'backfill')),
  captured_at    timestamptz not null default now(),
  primary key (unit_id, reading_date)
);
create index if not exists uod_date_idx on public.unit_odometer_daily (reading_date desc);
alter table public.unit_odometer_daily enable row level security;
drop policy if exists uod_select on public.unit_odometer_daily;
create policy uod_select on public.unit_odometer_daily for select using (public.can_see_page('payrollAudit') or public.dispatch_can_view());
revoke all on public.unit_odometer_daily from anon;
revoke insert, update, delete on public.unit_odometer_daily from authenticated;
grant select on public.unit_odometer_daily to authenticated;

create or replace function public.run_odometer_daily()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare et timestamp := now() at time zone 'America/New_York'; rid bigint;
begin
  if extract(hour from et) <> 23 then return jsonb_build_object('skipped', 'not 11 PM Eastern'); end if;
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/odometer-daily',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb, timeout_milliseconds := 120000) into rid;
  return jsonb_build_object('requested', rid);
end;
$$;
revoke all on function public.run_odometer_daily() from public, anon, authenticated;
grant execute on function public.run_odometer_daily() to service_role;

select cron.unschedule('odometer-daily') where exists (select 1 from cron.job where jobname = 'odometer-daily');
select cron.schedule('odometer-daily', '55 3,4 * * *', $cron$select public.run_odometer_daily();$cron$);
