-- The open-loads sync (20261202010000) fired 8 Alvys requests in the same second every 30 minutes,
-- on top of the other :00/:15/:30/:45 Alvys syncs. Alvys sits behind Cloudflare, which rate-limits
-- bursts (HTTP 429 / error 1015) and blocks our server for a while -- which then broke live pages
-- such as Spend per mile. Same schedule (every 30 minutes), but each status now runs on its own
-- minute, away from the quarter-hour slots the other syncs use.

select cron.unschedule('alvys-sync-loads-open-every-30-min')
where exists (select 1 from cron.job where jobname = 'alvys-sync-loads-open-every-30-min');

do $$
declare
  statuses text[] := array['Open', 'Covered', 'Dispatched', 'In Transit', 'En-Route', 'Queued', 'Reserved', 'Delivered'];
  minutes  int[]  := array[3, 6, 9, 12, 18, 21, 24, 27];
  i int;
begin
  for i in 1..array_length(statuses, 1) loop
    perform cron.schedule(
      'alvys-sync-loads-' || lower(replace(statuses[i], ' ', '-')) || '-every-30-min',
      format('%s,%s * * * *', minutes[i], minutes[i] + 30),
      format($job$
        select net.http_post(
          url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/alvys-sync-loads',
          headers := jsonb_build_object('Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
          body := jsonb_build_object('status', %L),
          timeout_milliseconds := 120000
        );
      $job$, statuses[i])
    );
  end loop;
end $$;
