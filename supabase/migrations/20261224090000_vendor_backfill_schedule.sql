-- Repair shop database step 3: run the one-time backfill in batches every 2 minutes until every stored document has been
-- read once, then the job removes itself. (Documents that errored are retried by hand at the end, not in this loop.)
create or replace function public.vendor_backfill_tick() returns text
language plpgsql security definer set search_path = public as $$
declare left_docs int;
begin
  select (select count(*) from work_order_documents d join work_orders w on w.id = d.work_order_id
           where not coalesce(w.voided, false)
             and not exists (select 1 from vendor_backfill_progress p where p.source = 'wo_doc' and p.source_id = d.id))
       + (select count(*) from inbound_receipts r where r.storage_path is not null
             and not exists (select 1 from vendor_backfill_progress p where p.source = 'receipt' and p.source_id = r.id))
    into left_docs;
  if left_docs = 0 then
    perform cron.unschedule(jobid) from cron.job where jobname = 'vendor-backfill-batches';
    return 'done';
  end if;
  perform public.sync_track('vendor-backfill-batches', net.http_post(timeout_milliseconds := 150000,
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/vendor-backfill',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{"limit":12}'::jsonb));
  return left_docs || ' left';
end $$;
revoke all on function public.vendor_backfill_tick() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'vendor-backfill-batches';
select cron.schedule('vendor-backfill-batches', '*/2 * * * *', $$select public.vendor_backfill_tick()$$);
