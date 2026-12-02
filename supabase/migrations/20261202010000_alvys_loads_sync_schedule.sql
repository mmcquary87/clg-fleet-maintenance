-- Schedule the Alvys loads sync and make the planning load views match what it now syncs (2026-12-02)
--
-- alvys-sync-loads was manual-only and last ran in August, so alvys_loads held only Completed /
-- Delivered loads and the planning agent saw no open loads at all. Alvys's loads/search takes a status
-- and no date filter (and does not return loads in date order), so the schedule is:
--   * every 30 minutes: the small "open" statuses plus Delivered (80 / 17 / 20 / 30 loads, one page each)
--   * weekly (Sunday 03:00 UTC): a full pass over Completed in 8 chunks of 15 pages (150 loads a page;
--     12,930 loads today = 87 pages; the chunks cover up to 120 pages / 18,000 loads, so add chunks if
--     Completed ever passes that)
-- Uses the Vault secret 'service_role_key' and the real project URL.
--
-- Views: "open" is now an allow-list of open statuses AND the row must have been seen in the last 3 hours.
-- A load that left the open set (e.g. Dispatched -> Completed without passing through Delivered) is no
-- longer returned by the open sync, so without the freshness check it would sit in alvys_loads as
-- "Dispatched" forever. History now also counts the post-delivery statuses (Invoiced, Paid, ...).
--
-- BACK OUT: select cron.unschedule('alvys-sync-loads-open-every-30-min');
--           select cron.unschedule('alvys-sync-loads-completed-chunk-' || i) for i in 0..7;
--           and re-run the view definitions from 20261111060000_planning_loads_open_vs_history.sql.

create or replace view planning_loads_v as
select
  al.alvys_load_id, al.load_number, al.customer_name, al.status, al.loaded_miles,
  al.linehaul_amount, al.customer_rate_amount, al.stops,
  al.scheduled_pickup_at, al.scheduled_delivery_at, al.pickup_window_end, al.pickup_appointment_at,
  al.delivery_window_end, al.delivery_appointment_at, al.picked_up_at, al.delivered_at, al.synced_at
from alvys_loads al
where al.status in ('Open', 'Covered', 'Dispatched', 'In Transit', 'En-Route', 'Queued', 'Reserved')
  and al.synced_at >= now() - interval '3 hours'
  and exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('planning_agent', 'admin'));

create or replace view planning_load_history_v as
select
  al.alvys_load_id, al.load_number, al.customer_name, al.status, al.loaded_miles,
  al.linehaul_amount, al.customer_rate_amount,
  al.scheduled_pickup_at, al.scheduled_delivery_at, al.pickup_window_end, al.pickup_appointment_at,
  al.delivery_window_end, al.delivery_appointment_at, al.picked_up_at, al.delivered_at
from alvys_loads al
where al.status in ('Completed', 'Delivered', 'Invoiced', 'Paid', 'Carrier Paid', 'Released-Carrier Paid', 'Financed', 'Trip Completed')
  and al.scheduled_pickup_at >= now() - interval '365 days'
  and exists (select 1 from profiles p where p.id = auth.uid() and p.role in ('planning_agent', 'admin'));

select cron.schedule(
  'alvys-sync-loads-open-every-30-min',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/alvys-sync-loads',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := jsonb_build_object('status', s),
    timeout_milliseconds := 120000
  )
  from unnest(array['Open', 'Covered', 'Dispatched', 'In Transit', 'En-Route', 'Queued', 'Reserved', 'Delivered']) as s;
  $$
);

do $$
declare i int;
begin
  for i in 0..7 loop
    perform cron.schedule(
      'alvys-sync-loads-completed-chunk-' || i,
      format('%s %s * * 0', (i % 6) * 10, 3 + (i / 6)),
      format($job$
        select net.http_post(
          url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/alvys-sync-loads',
          headers := jsonb_build_object('Content-Type', 'application/json',
            'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
          body := jsonb_build_object('status', 'Completed', 'startPage', %s, 'maxPages', 15),
          timeout_milliseconds := 120000
        );
      $job$, i * 15)
    );
  end loop;
end $$;
