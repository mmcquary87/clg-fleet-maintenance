-- Repair shop database step 3: backfill progress. One row per document handled by the vendor-backfill edge function,
-- so a run can stop and resume, and running it twice changes nothing (a document already 'done' / 'skipped' is never
-- read again). Service role writes; fleet roles can read the report.
create table if not exists public.vendor_backfill_progress (
  source text not null check (source in ('wo_doc', 'receipt', 'gps')),
  source_id uuid not null,
  status text not null check (status in ('done', 'skipped', 'error')),
  vendor_id uuid references public.vendors(id) on delete set null,
  matched_by text,
  created_vendor boolean not null default false,
  filled text[],
  note text,
  processed_at timestamptz not null default now(),
  primary key (source, source_id)
);
alter table public.vendor_backfill_progress enable row level security;
drop policy if exists vendor_backfill_progress_read on public.vendor_backfill_progress;
create policy vendor_backfill_progress_read on public.vendor_backfill_progress for select using (public.shopdb_can_read());

-- The backfill report (spec 5.4 step 5).
create or replace function public.vendor_backfill_report() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.shopdb_can_read() then null else jsonb_build_object(
    'documents', (select jsonb_object_agg(k, n) from (select source || ':' || status k, count(*) n from vendor_backfill_progress group by 1) x),
    'remaining_wo_docs', (select count(*) from work_order_documents d join work_orders w on w.id = d.work_order_id
                           where not coalesce(w.voided, false)
                             and not exists (select 1 from vendor_backfill_progress p where p.source = 'wo_doc' and p.source_id = d.id and p.status <> 'error')),
    'remaining_receipts', (select count(*) from inbound_receipts r where r.storage_path is not null
                             and not exists (select 1 from vendor_backfill_progress p where p.source = 'receipt' and p.source_id = r.id and p.status <> 'error')),
    'new_vendors', (select count(*) from vendor_backfill_progress where created_vendor),
    'vendors_full_address', (select count(*) from vendors where street is not null and city is not null and state is not null),
    'vendors_city_only', (select count(*) from vendors where street is null and city is not null),
    'vendors_missing_location', (select count(*) from vendors where city is null and street is null and lat is null),
    'vendors_with_phone', (select count(*) from vendors where phone_normalized is not null),
    'vendors_geocoded', (select jsonb_object_agg(coalesce(geocode_quality, 'not yet'), n) from (select geocode_quality, count(*) n from vendors group by 1) g),
    'gps_inferred', (select count(*) from vendors where location_source = 'gps_inferred'),
    'duplicate_candidates_open', (select count(*) from vendor_duplicate_candidates where status = 'open'),
    'pending_review', (select count(*) from vendors where status = 'pending_review')
  ) end;
$$;
grant execute on function public.vendor_backfill_report() to authenticated, service_role;
revoke execute on function public.vendor_backfill_report() from anon;
