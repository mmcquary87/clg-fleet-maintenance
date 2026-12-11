-- Refresh the device inventory from Samsara every 6 hours (samsara-sync-devices): new gateways Samsara knows about
-- are added, and health / last seen / "unit Samsara reports it on" are refreshed for the ones already tracked.
-- It never changes CLG OS's own status, unit or location.
-- BACK OUT: select cron.unschedule('samsara-sync-devices-6h');
select cron.unschedule('samsara-sync-devices-6h') where exists (select 1 from cron.job where jobname = 'samsara-sync-devices-6h');
select cron.schedule(
  'samsara-sync-devices-6h',
  '25 */6 * * *',
  $cron$
    select net.http_post(
      url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/samsara-sync-devices',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
      body := '{}'::jsonb
    );
  $cron$
);
