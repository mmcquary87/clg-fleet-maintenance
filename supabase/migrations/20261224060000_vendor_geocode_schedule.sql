-- Repair shop database: geocode shops every 15 minutes (vendor-geocode edge function; US Census + OSM Nominatim for
-- city-only). Tracked in System health like the other scheduled jobs.
select cron.unschedule(jobid) from cron.job where jobname = 'vendor-geocode-every-15-min';
select cron.schedule('vendor-geocode-every-15-min', '9,24,39,54 * * * *', $$
  select public.sync_track('vendor-geocode-every-15-min', net.http_post(timeout_milliseconds := 150000,
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/vendor-geocode',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb));
$$);
insert into public.sync_expectations (job, label, max_age, alerts_on)
values ('vendor-geocode-every-15-min', 'Repair shop geocoder', interval '1 hour', true)
on conflict (job) do update set label = excluded.label, max_age = excluded.max_age;
