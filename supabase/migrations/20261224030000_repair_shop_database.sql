-- Repair shop database + breakdown shop recommendations (spec: "Repair Shop Database & Breakdown Vendor Recommendation",
-- 2026-12-24). Step 1 of the build order: schema, settings defaults, category map, capabilities.
--
-- Diffed against the live schema first (2026-12-24): vendors had id, name, specialty_category, contact, contact_name,
-- contact_email, phone, address, notes, intacct_vendor_id, created_at; no vendor_aliases / duplicate / recommendation /
-- settings / category-map tables existed; pg_trgm was available but not installed; vendor_merge() (20261215010000)
-- already merges vendors (admin only) -- reused for the duplicate queue, extended to the new maintenance role below.
--
-- Access (spec rule 7): any signed-in user keeps reading/writing vendors as before (existing policy, unchanged). The NEW
-- tables and the cost/turnaround statistics are limited to fleet roles: admin, maintenance, mechanic, dispatcher,
-- operations, safety, finance, viewer (read). Drivers, recruiters and the planning agent can't read them.
-- Approving a new shop, marking do-not-use and resolving duplicates: admin + maintenance (vendors_status_guard trigger).

create extension if not exists pg_trgm with schema extensions;

-- ---------- role helpers
create or replace function public.shopdb_role() returns text
language sql stable security definer set search_path = public as $$
  select case when auth.role() = 'service_role' then 'service' else (select p.role::text from profiles p where p.id = auth.uid()) end;
$$;
create or replace function public.shopdb_can_read() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.shopdb_role() in ('service','admin','maintenance','mechanic','dispatcher','operations','safety','finance','viewer'), false);
$$;
create or replace function public.shopdb_can_recommend() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.shopdb_role() in ('service','admin','maintenance','mechanic','dispatcher','operations','safety'), false);
$$;
create or replace function public.shopdb_can_approve() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.shopdb_role() in ('service','admin','maintenance'), false);
$$;

-- ---------- normalizers
create or replace function public.vendor_norm_name(p text) returns text
language sql immutable parallel safe as $$
  select nullif(btrim(regexp_replace(
    regexp_replace(' ' || regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g') || ' ',
                   ' (inc|llc|l l c|co|corp|corporation|company|ltd|incorporated) ', ' ', 'g'),
    '\s+', ' ', 'g')), '');
$$;
create or replace function public.phone_e164(p text) returns text
language sql immutable parallel safe as $$
  select case
    when length(d) = 10 then '+1' || d
    when length(d) = 11 and left(d, 1) = '1' then '+' || d
    else null end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;

-- ---------- vendors: new columns (old address / phone / specialty_category kept for compatibility)
alter table public.vendors
  add column if not exists street text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists zip text,
  add column if not exists lat numeric,
  add column if not exists lng numeric,
  add column if not exists geocoded_at timestamptz,
  add column if not exists geocode_quality text check (geocode_quality in ('rooftop', 'street', 'city', 'failed')),
  add column if not exists phone_normalized text,
  add column if not exists website text,
  add column if not exists is_mobile_service boolean,
  add column if not exists is_24_7 boolean,
  add column if not exists status text not null default 'active' check (status in ('active', 'pending_review', 'do_not_use')),
  add column if not exists do_not_use_reason text,
  add column if not exists field_sources jsonb not null default '{}'::jsonb,   -- {"phone": {"source": "receipt|manual|places|gps_inferred", "at": "..."}}
  add column if not exists first_seen_at timestamptz,
  add column if not exists last_used_at date,
  add column if not exists location_source text;                             -- receipt | manual | places | gps_inferred
update public.vendors set first_seen_at = created_at where first_seen_at is null;
update public.vendors v set last_used_at = x.d
  from (select vendor_id, max(coalesce(date_closed, date_opened)) d from public.work_orders
        where vendor_id is not null and not coalesce(voided, false) group by vendor_id) x
 where x.vendor_id = v.id and v.last_used_at is null;
update public.vendors set phone_normalized = public.phone_e164(phone) where phone_normalized is null and phone is not null;
create index if not exists vendors_norm_name_trgm on public.vendors using gin (public.vendor_norm_name(name) extensions.gin_trgm_ops);
create index if not exists vendors_phone_norm_idx on public.vendors (phone_normalized);
create index if not exists vendors_latlng_idx on public.vendors (lat, lng) where lat is not null;

-- A person's edit marks the field as 'manual' so a later receipt never overwrites it (spec rule 3). Writes from the
-- service role (receipt pipeline, backfill, geocoder) set field_sources themselves.
create or replace function public.vendors_track_manual_edits() returns trigger
language plpgsql security definer set search_path = public as $$
declare f text; src jsonb := coalesce(new.field_sources, '{}'::jsonb);
begin
  if public.shopdb_role() = 'service' or current_setting('clg.vendor_pipeline', true) = 'on' then return new; end if;
  foreach f in array array['street','city','state','zip','phone','contact_email','website','is_mobile_service','is_24_7','address'] loop
    if (to_jsonb(new) -> f) is distinct from (to_jsonb(old) -> f) then
      src := src || jsonb_build_object(f, jsonb_build_object('source', 'manual', 'at', now()));
    end if;
  end loop;
  if new.phone is distinct from old.phone then new.phone_normalized := public.phone_e164(new.phone); end if;
  -- address change by a person -> re-geocode on the next geocoder run
  if (new.street, new.city, new.state, new.zip) is distinct from (old.street, old.city, old.state, old.zip) then
    new.geocoded_at := null; new.geocode_quality := null; new.lat := null; new.lng := null;
  end if;
  new.field_sources := src;
  return new;
end $$;
drop trigger if exists vendors_track_manual_edits on public.vendors;
create trigger vendors_track_manual_edits before update on public.vendors
  for each row execute function public.vendors_track_manual_edits();

-- Only admin / maintenance (or the pipeline) can approve a shop or mark it do-not-use.
create or replace function public.vendors_status_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.first_seen_at is null then new.first_seen_at := now(); end if;
    if new.phone_normalized is null then new.phone_normalized := public.phone_e164(new.phone); end if;
    return new;
  end if;
  if new.status is distinct from old.status and not public.shopdb_can_approve() then
    raise exception 'Only admin or maintenance can change a shop''s status';
  end if;
  if new.status = 'do_not_use' and coalesce(btrim(new.do_not_use_reason), '') = '' then
    raise exception 'Give a reason when marking a shop do-not-use';
  end if;
  return new;
end $$;
drop trigger if exists vendors_status_guard on public.vendors;
create trigger vendors_status_guard before insert or update on public.vendors
  for each row execute function public.vendors_status_guard();

-- ---------- aliases: every raw vendor string seen on a receipt
create table if not exists public.vendor_aliases (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  alias_name text not null,
  alias_city text,
  alias_norm text generated always as (public.vendor_norm_name(alias_name)) stored,
  source text not null default 'receipt' check (source in ('receipt', 'manual')),
  created_at timestamptz not null default now()
);
create unique index if not exists vendor_aliases_uidx on public.vendor_aliases (alias_norm, coalesce(lower(btrim(alias_city)), ''));
create index if not exists vendor_aliases_vendor_idx on public.vendor_aliases (vendor_id);
alter table public.vendor_aliases enable row level security;
drop policy if exists vendor_aliases_read on public.vendor_aliases;
create policy vendor_aliases_read on public.vendor_aliases for select using (public.shopdb_can_read());
drop policy if exists vendor_aliases_write on public.vendor_aliases;
create policy vendor_aliases_write on public.vendor_aliases for all using (public.shopdb_can_approve()) with check (public.shopdb_can_approve());

-- ---------- duplicate review queue (never auto-merged)
create table if not exists public.vendor_duplicate_candidates (
  id uuid primary key default gen_random_uuid(),
  vendor_a uuid not null references public.vendors(id) on delete cascade,
  vendor_b uuid not null references public.vendors(id) on delete cascade,
  similarity numeric,
  reason text,
  status text not null default 'open' check (status in ('open', 'merged', 'not_duplicate')),
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (vendor_a <> vendor_b)
);
create unique index if not exists vendor_dup_pair_uidx on public.vendor_duplicate_candidates (least(vendor_a, vendor_b), greatest(vendor_a, vendor_b));
alter table public.vendor_duplicate_candidates enable row level security;
drop policy if exists vendor_dup_read on public.vendor_duplicate_candidates;
create policy vendor_dup_read on public.vendor_duplicate_candidates for select using (public.shopdb_can_read());
drop policy if exists vendor_dup_write on public.vendor_duplicate_candidates;
create policy vendor_dup_write on public.vendor_duplicate_candidates for all using (public.shopdb_can_approve()) with check (public.shopdb_can_approve());

-- ---------- settings (spec 4.6). status 'pending' = default not yet confirmed by Michael (UI shows "Default").
create table if not exists public.vendor_reco_settings (
  key text primary key,
  value jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed')),
  label text,
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.vendor_reco_settings (key, value, label) values
  ('radius_mi', '50', 'Search radius (miles)'),
  ('radius_expand_mi', '100', 'Expanded radius when too few shops (miles)'),
  ('max_results', '3', 'Shops shown'),
  ('weights', '{"distance":0.35,"speed":0.20,"cost":0.15,"experience":0.15,"repeat":0.10,"recency":0.05}', 'Ranking weights'),
  ('mobile_bonus', '0.15', 'Bonus for mobile service when the truck can''t move'),
  ('limited_history_min_jobs', '2', 'Jobs needed before a shop loses the Limited history badge'),
  ('recency_window_months', '12', 'Recently used window (months)'),
  ('repeat_repair_window_days', '30', 'Repeat repair window (days)'),
  ('online_lookup_enabled', 'false', 'Online shop lookup (needs a maps account)'),
  ('new_vendor_approver_role', '"maintenance"', 'Who approves new shops'),
  ('location_stale_minutes', '30', 'Truck location counts as old after (minutes)')
on conflict (key) do nothing;
alter table public.vendor_reco_settings enable row level security;
drop policy if exists vendor_reco_settings_read on public.vendor_reco_settings;
create policy vendor_reco_settings_read on public.vendor_reco_settings for select using (public.shopdb_can_read());
drop policy if exists vendor_reco_settings_write on public.vendor_reco_settings;
create policy vendor_reco_settings_write on public.vendor_reco_settings for update using (public.is_admin_user()) with check (public.is_admin_user());
create or replace function public.vendor_reco_setting(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$ select value from vendor_reco_settings where key = p_key $$;

-- ---------- issue category map (spec 7), editable
create table if not exists public.issue_category_map (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('dvir', 'fault')),
  pattern text not null,               -- case-insensitive regex matched against the DVIR defect type / DTC code + description
  category public.wo_category not null,
  priority int not null default 100,   -- lower wins
  created_at timestamptz not null default now(),
  unique (source_type, pattern)
);
insert into public.issue_category_map (source_type, pattern, category, priority) values
  ('dvir', 'tire|wheel|rim|lug', 'Tires', 10),
  ('dvir', 'brake', 'Brakes', 10),
  ('dvir', 'light|lamp|electric|wiring|horn|battery', 'Electrical', 20),
  ('dvir', 'air ?line|suspension|air bag|spring', 'Suspension', 20),
  ('dvir', 'coupl|fifth ?wheel|king ?pin', 'General Repair', 30),
  ('fault', 'abs|brake', 'Brakes', 10),
  ('fault', 'dpf|def|scr|egr|nox|aftertreat|regen|doser|urea', 'Emissions / Aftertreatment', 10),
  ('fault', 'trans|gear|clutch|shift', 'Transmission', 20),
  ('fault', 'volt|batter|alternator|electric|wiring|sensor circuit', 'Electrical', 30),
  ('fault', 'engine|oil|coolant|fuel|turbo|injector|crank|cam', 'Engine', 40)
on conflict (source_type, pattern) do nothing;
alter table public.issue_category_map enable row level security;
drop policy if exists issue_category_map_read on public.issue_category_map;
create policy issue_category_map_read on public.issue_category_map for select using (public.shopdb_can_read());
drop policy if exists issue_category_map_write on public.issue_category_map;
create policy issue_category_map_write on public.issue_category_map for all using (public.shopdb_can_approve()) with check (public.shopdb_can_approve());
create or replace function public.issue_category_for(p_source text, p_text text) returns public.wo_category
language sql stable security definer set search_path = public as $$
  select coalesce((select category from issue_category_map where source_type = p_source and coalesce(p_text, '') ~* pattern
                   order by priority limit 1), 'General Repair'::wo_category);
$$;

-- ---------- recommendation log (spec 4.5)
create table if not exists public.breakdown_recommendations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unit_id uuid references public.units(id) on delete set null,
  driver_id text,
  work_order_id uuid references public.work_orders(id) on delete set null,
  issue_category public.wo_category not null,
  truck_lat numeric,
  truck_lng numeric,
  location_source text,                 -- samsara | manual
  truck_can_move boolean,
  radius_used_mi numeric,
  results jsonb not null default '[]'::jsonb,
  chosen_vendor_id uuid references public.vendors(id) on delete set null,
  chosen_rank int,
  chosen_at timestamptz,
  chosen_by text,
  outcome_note text
);
create index if not exists breakdown_reco_unit_idx on public.breakdown_recommendations (unit_id, created_at desc);
alter table public.breakdown_recommendations enable row level security;
drop policy if exists breakdown_reco_read on public.breakdown_recommendations;
create policy breakdown_reco_read on public.breakdown_recommendations for select using (public.shopdb_can_read());
drop policy if exists breakdown_reco_insert on public.breakdown_recommendations;
create policy breakdown_reco_insert on public.breakdown_recommendations for insert with check (public.shopdb_can_recommend());
drop policy if exists breakdown_reco_update on public.breakdown_recommendations;
create policy breakdown_reco_update on public.breakdown_recommendations for update using (public.shopdb_can_recommend()) with check (public.shopdb_can_recommend());

-- ---------- capabilities per vendor x category (spec 4.3), non-voided, non-estimate work orders only
create materialized view if not exists public.vendor_capabilities_mv as
with wo as (
  select id, vendor_id, unit_id, category, cost, date_opened, date_closed, warranty_recovery_amount
  from public.work_orders
  where vendor_id is not null and not coalesce(voided, false) and not coalesce(is_estimate, false)
), win as (
  select coalesce((select value::text::int from public.vendor_reco_settings where key = 'repeat_repair_window_days'), 30) as d
), rep as (
  select w.id, exists (
    select 1 from public.work_orders w2, win
    where w2.unit_id = w.unit_id and w2.category = w.category and w2.id <> w.id
      and not coalesce(w2.voided, false) and not coalesce(w2.is_estimate, false)
      and w2.date_opened > coalesce(w.date_closed, w.date_opened)
      and w2.date_opened <= coalesce(w.date_closed, w.date_opened) + win.d
  ) as repeated
  from wo w where w.unit_id is not null
)
select w.vendor_id, w.category,
  count(*)::int as job_count,
  max(coalesce(w.date_closed, w.date_opened)) as last_job_date,
  percentile_cont(0.5) within group (order by w.cost) filter (where w.cost > 0) as median_cost,
  avg((w.date_closed - w.date_opened)::numeric) filter (where w.date_closed is not null and w.date_closed >= w.date_opened) as avg_turnaround_days,
  avg(case when r.repeated then 1.0 else 0.0 end) filter (where r.id is not null) as repeat_repair_rate,
  coalesce(sum(w.warranty_recovery_amount), 0) as warranty_recovery_total
from wo w left join rep r on r.id = w.id
group by w.vendor_id, w.category;
create unique index if not exists vendor_capabilities_mv_uidx on public.vendor_capabilities_mv (vendor_id, category);
revoke all on public.vendor_capabilities_mv from anon, authenticated;

-- Fleet benchmarks per category (median cost, 90th percentile turnaround) for scoring.
create materialized view if not exists public.vendor_category_benchmarks_mv as
select category,
  percentile_cont(0.5) within group (order by cost) filter (where cost > 0) as fleet_median_cost,
  percentile_cont(0.9) within group (order by (date_closed - date_opened)) filter (where date_closed is not null and date_closed >= date_opened) as fleet_p90_turnaround_days
from public.work_orders
where vendor_id is not null and not coalesce(voided, false) and not coalesce(is_estimate, false)
group by category;
create unique index if not exists vendor_category_benchmarks_mv_uidx on public.vendor_category_benchmarks_mv (category);
revoke all on public.vendor_category_benchmarks_mv from anon, authenticated;

-- Readable views, gated by role (a materialized view can't carry RLS).
create or replace view public.vendor_capabilities as
  select * from public.vendor_capabilities_mv where public.shopdb_can_read();
create or replace view public.vendor_category_benchmarks as
  select * from public.vendor_category_benchmarks_mv where public.shopdb_can_read();
revoke all on public.vendor_capabilities, public.vendor_category_benchmarks from anon;
grant select on public.vendor_capabilities, public.vendor_category_benchmarks to authenticated;

create or replace function public.vendor_capabilities_refresh() returns void
language plpgsql security definer set search_path = public as $$
begin
  refresh materialized view concurrently public.vendor_capabilities_mv;
  refresh materialized view concurrently public.vendor_category_benchmarks_mv;
end $$;
revoke all on function public.vendor_capabilities_refresh() from public, anon;
grant execute on function public.vendor_capabilities_refresh() to authenticated, service_role;

-- Refresh nightly, and shortly after any work order closes / changes vendor (debounced: a flag the 5-minute job picks up).
create table if not exists public.vendor_capabilities_dirty (id int primary key default 1 check (id = 1), dirty_at timestamptz);
alter table public.vendor_capabilities_dirty enable row level security;
create or replace function public.work_orders_mark_capabilities_dirty() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status or new.vendor_id is distinct from old.vendor_id
     or new.cost is distinct from old.cost or new.voided is distinct from old.voided or new.date_closed is distinct from old.date_closed then
    insert into vendor_capabilities_dirty (id, dirty_at) values (1, now()) on conflict (id) do update set dirty_at = now();
  end if;
  return null;
end $$;
drop trigger if exists work_orders_mark_capabilities_dirty on public.work_orders;
create trigger work_orders_mark_capabilities_dirty after insert or update on public.work_orders
  for each row execute function public.work_orders_mark_capabilities_dirty();

create or replace function public.vendor_capabilities_refresh_if_dirty() returns text
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from vendor_capabilities_dirty where dirty_at is not null) then
    update vendor_capabilities_dirty set dirty_at = null;
    perform vendor_capabilities_refresh();
    return 'refreshed';
  end if;
  return 'clean';
end $$;
revoke all on function public.vendor_capabilities_refresh_if_dirty() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname in ('vendor-capabilities-refresh-dirty', 'vendor-capabilities-refresh-nightly');
select cron.schedule('vendor-capabilities-refresh-dirty', '*/5 * * * *', $$select public.vendor_capabilities_refresh_if_dirty()$$);
select cron.schedule('vendor-capabilities-refresh-nightly', '17 7 * * *', $$select public.vendor_capabilities_refresh()$$);

-- vendor_merge (20261215010000) redefined: admin OR maintenance can merge (was admin only), and it now also re-points
-- aliases and breakdown recommendations, fills the new address/geo fields from the merged shops, marks the duplicate
-- candidates merged and flags capabilities for refresh. Same signature, so the Vendors page keeps working.
create or replace function public.vendor_merge(p_keep uuid, p_merge uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare moved int; removed int; m record; v_who text;
begin
  if not public.shopdb_can_approve() then raise exception 'Only admin or maintenance can merge vendors'; end if;
  if p_keep is null or p_merge is null or array_length(p_merge, 1) is null then raise exception 'Pick a vendor to keep and at least one to merge into it'; end if;
  if p_keep = any (p_merge) then raise exception 'The vendor you keep cannot also be merged away'; end if;
  if not exists (select 1 from vendors where id = p_keep) then raise exception 'Vendor to keep not found'; end if;
  v_who := coalesce((select full_name from profiles where id = auth.uid()), 'service');
  perform set_config('clg.vendor_pipeline', 'on', true);   -- a merge is not a manual field edit

  -- Keep any detail the kept vendor is missing (most complete wins; the kept shop's own values are never replaced).
  for m in select * from vendors where id = any (p_merge) order by created_at loop
    update vendors k set
      specialty_category = coalesce(k.specialty_category, m.specialty_category),
      contact = coalesce(k.contact, m.contact), contact_name = coalesce(k.contact_name, m.contact_name),
      contact_email = coalesce(k.contact_email, m.contact_email), phone = coalesce(k.phone, m.phone),
      address = coalesce(k.address, m.address), intacct_vendor_id = coalesce(k.intacct_vendor_id, m.intacct_vendor_id),
      notes = case when m.notes is null then k.notes when k.notes is null then m.notes else k.notes || E'\n' || m.notes end,
      street = coalesce(k.street, m.street), city = coalesce(k.city, m.city), state = coalesce(k.state, m.state), zip = coalesce(k.zip, m.zip),
      lat = coalesce(k.lat, m.lat), lng = coalesce(k.lng, m.lng),
      geocode_quality = case when k.lat is null then m.geocode_quality else k.geocode_quality end,
      geocoded_at = case when k.lat is null then m.geocoded_at else k.geocoded_at end,
      location_source = case when k.lat is null then m.location_source else k.location_source end,
      phone_normalized = coalesce(k.phone_normalized, m.phone_normalized), website = coalesce(k.website, m.website),
      is_mobile_service = coalesce(k.is_mobile_service, m.is_mobile_service), is_24_7 = coalesce(k.is_24_7, m.is_24_7),
      first_seen_at = least(k.first_seen_at, m.first_seen_at), last_used_at = greatest(k.last_used_at, m.last_used_at),
      field_sources = m.field_sources || k.field_sources
    where k.id = p_keep;
  end loop;

  update vendor_aliases a set vendor_id = p_keep where a.vendor_id = any (p_merge)
    and not exists (select 1 from vendor_aliases a2 where a2.vendor_id = p_keep and a2.alias_norm = a.alias_norm
                    and coalesce(lower(btrim(a2.alias_city)), '') = coalesce(lower(btrim(a.alias_city)), ''));
  update breakdown_recommendations set chosen_vendor_id = p_keep where chosen_vendor_id = any (p_merge);
  update vendor_duplicate_candidates set status = 'merged', resolved_by = v_who, resolved_at = now()
   where status = 'open' and ((vendor_a = p_keep and vendor_b = any (p_merge)) or (vendor_b = p_keep and vendor_a = any (p_merge)));
  update work_orders set vendor_id = p_keep where vendor_id = any (p_merge);
  get diagnostics moved = row_count;
  delete from vendors where id = any (p_merge);
  get diagnostics removed = row_count;
  insert into vendor_capabilities_dirty (id, dirty_at) values (1, now()) on conflict (id) do update set dirty_at = now();
  return jsonb_build_object('work_orders_moved', moved, 'vendors_removed', removed);
end $$;
revoke all on function public.vendor_merge(uuid, uuid[]) from public, anon;
grant execute on function public.vendor_merge(uuid, uuid[]) to authenticated;
