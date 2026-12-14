-- Payroll week is TUESDAY 00:00 through MONDAY 23:59 Eastern (not Monday-Sunday). The empty-mile audit now builds Tuesday-start weeks and
-- runs Tuesday 7 AM ET for the week that just ended. Old Monday-start rows (week of Nov 30) are removed; they are rebuilt as Tuesday weeks.
-- BACK OUT: restore run_empty_mile_audit() from 20261214010000 and its cron '0 11,12 * * 1'.
delete from public.empty_mile_audit_legs where extract(dow from week_start) <> 2;
delete from public.empty_mile_audit_lines where extract(dow from week_start) <> 2;

create or replace function public.run_empty_mile_audit()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare et timestamp := now() at time zone 'America/New_York'; rid bigint;
begin
  if extract(dow from et) <> 2 or extract(hour from et) <> 7 then return jsonb_build_object('skipped', 'not Tuesday 7 AM Eastern'); end if;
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
select cron.schedule('empty-mile-audit', '0 11,12 * * 2', $cron$select public.run_empty_mile_audit();$cron$);
