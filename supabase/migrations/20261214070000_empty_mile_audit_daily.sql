-- Daily empty-mile audit: runs every day 7 AM ET for the payroll week-to-date (through yesterday), so corrections stay small.
-- Tuesday's run covers the whole finished week. through_date = last day included in the line.
-- BACK OUT: restore the Tuesday-only guard/cron from 20261214060000.
alter table public.empty_mile_audit_lines add column if not exists through_date date;

create or replace function public.run_empty_mile_audit()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare et timestamp := now() at time zone 'America/New_York'; rid bigint;
begin
  if extract(hour from et) <> 7 then return jsonb_build_object('skipped', 'not 7 AM Eastern'); end if;
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/empty-mile-audit',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb, timeout_milliseconds := 120000) into rid;
  return jsonb_build_object('requested', rid);
end;
$$;
revoke all on function public.run_empty_mile_audit() from public, anon, authenticated;
grant execute on function public.run_empty_mile_audit() to service_role;

select cron.unschedule('empty-mile-audit') where exists (select 1 from cron.job where jobname = 'empty-mile-audit');
select cron.schedule('empty-mile-audit', '0 11,12 * * *', $cron$select public.run_empty_mile_audit();$cron$);
