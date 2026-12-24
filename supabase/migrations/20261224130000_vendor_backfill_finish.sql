-- Repair shop database backfill, finishing touches:
--   * A document the extraction API rejects outright (4xx: e.g. a file whose contents don't match its type) is recorded as
--     'skipped', not 'error', so it isn't re-sent (and re-billed) on every batch.
--   * The scheduled job now finishes the whole backfill on its own: documents -> GPS fallback for shops still without any
--     location (spec 5.4 step 3) -> duplicate detection -> it removes itself.
create or replace function public.vendor_backfill_progress_permanent() returns trigger
language plpgsql as $$
begin
  if new.status = 'error' and coalesce(new.note, '') ~ '^scan: 4\d\d' then
    new.status := 'skipped';
    new.note := 'extraction refused the file: ' || new.note;
  end if;
  return new;
end $$;
drop trigger if exists vendor_backfill_progress_permanent on public.vendor_backfill_progress;
create trigger vendor_backfill_progress_permanent before insert or update on public.vendor_backfill_progress
  for each row execute function public.vendor_backfill_progress_permanent();
update public.vendor_backfill_progress set status = status where status = 'error';   -- apply to rows already there

create or replace function public.vendor_backfill_tick() returns text
language plpgsql security definer set search_path = public as $$
declare left_docs int; left_gps int; v_mode text; v_body jsonb;
begin
  select (select count(*) from work_order_documents d join work_orders w on w.id = d.work_order_id
           where not coalesce(w.voided, false)
             and not exists (select 1 from vendor_backfill_progress p where p.source = 'wo_doc' and p.source_id = d.id))
       + (select count(*) from inbound_receipts r where r.storage_path is not null
             and not exists (select 1 from vendor_backfill_progress p where p.source = 'receipt' and p.source_id = r.id))
    into left_docs;
  select count(*) into left_gps from vendors v
   where v.lat is null and v.street is null and v.city is null and v.status <> 'do_not_use'
     and not exists (select 1 from vendor_backfill_progress p where p.source = 'gps' and p.source_id = v.id);
  if left_docs > 0 then v_mode := 'docs'; v_body := '{"limit":12}';
  elsif left_gps > 0 then v_mode := 'gps'; v_body := '{"mode":"gps","limit":15}';
  elsif not exists (select 1 from sync_runs where job = 'vendor-backfill' and summary like 'dupes:%' and started_at > now() - interval '1 day') then
    v_mode := 'dupes'; v_body := '{"mode":"dupes"}';
  else
    perform cron.unschedule(jobid) from cron.job where jobname = 'vendor-backfill-batches';
    return 'done';
  end if;
  perform public.sync_track('vendor-backfill-batches', net.http_post(timeout_milliseconds := 150000,
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/vendor-backfill',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := v_body));
  return v_mode || ': ' || left_docs || ' docs, ' || left_gps || ' shops for GPS';
end $$;
revoke all on function public.vendor_backfill_tick() from public, anon, authenticated;
