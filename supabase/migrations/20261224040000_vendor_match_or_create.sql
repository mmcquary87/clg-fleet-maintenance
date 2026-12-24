-- Repair shop database step 2: match a vendor seen on a receipt to a shop, or create one (spec 5.3).
--   1. exact alias (normalized name + city)       -> that shop
--   2. same normalized phone                       -> that shop
--   3. trigram similarity >= 0.6 on the normalized name, same city / ZIP (or a shop with no city on file yet) -> best match
--   4. otherwise a new shop with status 'pending_review'
-- Every raw string is saved as an alias. Fields are filled only when empty or last set by a receipt / GPS guess -- never
-- over a person's edit (field_sources.<field>.source = 'manual'). Called by the receipt pipeline (service role) and the
-- backfill; signed-in fleet roles may call it too (Receipt Inbox).

create or replace function public.vendor_parse_raw(p_raw text)
returns table (name text, city text, state text) language sql immutable as $$
  -- "Advantage Commercial Tire & Service, Inc. — Jacksonville, FL" -> name / city / state
  with s as (select btrim(coalesce(p_raw, '')) r),
  parts as (select r, (regexp_match(r, '^(.*?)\s+(?:—|–|-)\s+([^—–-]+)$')) m from s)
  select case when m is null then nullif(r, '') else btrim(m[1]) end,
         case when m is null then null else nullif(btrim(split_part(m[2], ',', 1)), '') end,
         case when m is null then null else nullif(upper(btrim(split_part(m[2], ',', 2))), '') end
  from parts;
$$;

create or replace function public.vendor_match_or_create(p_details jsonb, p_raw text default null, p_vendor_id uuid default null,
                                                         p_seen_on date default null, p_source text default 'receipt')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  d jsonb := coalesce(p_details, '{}'::jsonb);
  pr record;
  v_name text; v_city text; v_state text; v_zip text; v_phone text; v_norm text;
  v_id uuid := p_vendor_id; v_how text; v_created boolean := false; v_sim numeric;
  cur vendors%rowtype; src jsonb; f text; newval text; filled text[] := '{}';
begin
  if not (public.shopdb_can_recommend() or public.shopdb_role() = 'finance') then raise exception 'Not allowed'; end if;
  select * into pr from public.vendor_parse_raw(p_raw);
  v_name := coalesce(nullif(btrim(d ->> 'name'), ''), pr.name);
  if v_name is null or upper(v_name) in ('<UNKNOWN>', 'UNKNOWN', 'N/A') then
    v_name := null;
    if v_id is null then return jsonb_build_object('vendor_id', null, 'matched_by', 'no name'); end if;
  end if;
  v_city := coalesce(nullif(btrim(d ->> 'city'), ''), pr.city);
  v_state := upper(coalesce(nullif(btrim(d ->> 'state'), ''), pr.state));
  v_zip := nullif(left(regexp_replace(coalesce(d ->> 'zip', ''), '[^0-9]', '', 'g'), 5), '');
  v_phone := public.phone_e164(d ->> 'phone');
  v_norm := public.vendor_norm_name(v_name);

  if v_id is not null then v_how := 'linked work order';
  end if;
  if v_id is null and v_norm is not null then
    select vendor_id into v_id from vendor_aliases where alias_norm = v_norm and coalesce(lower(btrim(alias_city)), '') = coalesce(lower(btrim(v_city)), '') limit 1;
    if v_id is not null then v_how := 'alias'; end if;
  end if;
  if v_id is null and v_phone is not null then
    select id into v_id from vendors where phone_normalized = v_phone and status <> 'do_not_use' order by created_at limit 1;
    if v_id is null then select id into v_id from vendors where phone_normalized = v_phone order by created_at limit 1; end if;
    if v_id is not null then v_how := 'phone'; end if;
  end if;
  if v_id is null and v_norm is not null then
    select v.id, similarity(public.vendor_norm_name(v.name), v_norm) into v_id, v_sim
      from vendors v
     where similarity(public.vendor_norm_name(v.name), v_norm) >= 0.6
       and (v.city is null or v_city is null or lower(v.city) = lower(v_city) or (v_zip is not null and v.zip = v_zip))
     order by similarity(public.vendor_norm_name(v.name), v_norm) desc, v.created_at limit 1;
    if v_id is not null then v_how := 'name ' || round(v_sim, 2); end if;
  end if;
  if v_id is null then
    perform set_config('clg.vendor_pipeline', 'on', true);
    insert into vendors (name, status, first_seen_at, field_sources)
    values (left(v_name, 200), 'pending_review', coalesce(p_seen_on::timestamptz, now()), '{}'::jsonb)
    returning id into v_id;
    v_created := true; v_how := 'new';
  end if;

  if v_name is not null and v_norm is not null then
    insert into vendor_aliases (vendor_id, alias_name, alias_city, source)
    values (v_id, left(coalesce(nullif(btrim(p_raw), ''), v_name), 300), v_city, 'receipt')
    on conflict do nothing;
  end if;

  -- Fill empty / receipt-sourced fields only.
  select * into cur from vendors where id = v_id;
  src := coalesce(cur.field_sources, '{}'::jsonb);
  perform set_config('clg.vendor_pipeline', 'on', true);
  foreach f in array array['street','city','state','zip','phone','contact_email','website','is_mobile_service','is_24_7'] loop
    newval := case f
      when 'street' then nullif(btrim(d ->> 'street'), '')
      when 'city' then v_city when 'state' then v_state when 'zip' then v_zip
      when 'phone' then nullif(btrim(d ->> 'phone'), '')
      when 'contact_email' then nullif(btrim(d ->> 'email'), '')
      when 'website' then nullif(btrim(d ->> 'website'), '')
      when 'is_mobile_service' then d ->> 'isMobileService'
      when 'is_24_7' then d ->> 'is24x7' end;
    if newval is null then continue; end if;
    if (to_jsonb(cur) ->> f) is not null and coalesce(src -> f ->> 'source', 'legacy') not in (p_source, 'receipt', 'gps_inferred') then
      continue;   -- a person (or an older import) set it: keep it
    end if;
    if (to_jsonb(cur) ->> f) is not distinct from newval then continue; end if;
    filled := filled || f;
    src := src || jsonb_build_object(f, jsonb_build_object('source', p_source, 'at', now()));
  end loop;
  if array_length(filled, 1) > 0 then
    update vendors set
      street = case when 'street' = any(filled) then nullif(btrim(d ->> 'street'), '') else street end,
      city = case when 'city' = any(filled) then v_city else city end,
      state = case when 'state' = any(filled) then v_state else state end,
      zip = case when 'zip' = any(filled) then v_zip else zip end,
      phone = case when 'phone' = any(filled) then nullif(btrim(d ->> 'phone'), '') else phone end,
      phone_normalized = case when 'phone' = any(filled) then v_phone else phone_normalized end,
      contact_email = case when 'contact_email' = any(filled) then nullif(btrim(d ->> 'email'), '') else contact_email end,
      website = case when 'website' = any(filled) then nullif(btrim(d ->> 'website'), '') else website end,
      is_mobile_service = case when 'is_mobile_service' = any(filled) then (d ->> 'isMobileService')::boolean else is_mobile_service end,
      is_24_7 = case when 'is_24_7' = any(filled) then (d ->> 'is24x7')::boolean else is_24_7 end,
      -- address changed: geocode again (a GPS guess is replaced by the printed address)
      lat = case when filled && array['street','city','state','zip'] then null else lat end,
      lng = case when filled && array['street','city','state','zip'] then null else lng end,
      geocoded_at = case when filled && array['street','city','state','zip'] then null else geocoded_at end,
      geocode_quality = case when filled && array['street','city','state','zip'] then null else geocode_quality end,
      location_source = case when filled && array['street','city','state','zip'] then p_source else location_source end,
      field_sources = src
    where id = v_id;
  end if;
  if p_seen_on is not null then
    update vendors set last_used_at = greatest(coalesce(last_used_at, p_seen_on), p_seen_on) where id = v_id;
  end if;
  return jsonb_build_object('vendor_id', v_id, 'matched_by', v_how, 'created', v_created, 'filled', to_jsonb(filled));
end $$;
revoke all on function public.vendor_match_or_create(jsonb, text, uuid, date, text) from public, anon;
grant execute on function public.vendor_match_or_create(jsonb, text, uuid, date, text) to authenticated, service_role;

-- Duplicate detection across all shops (spec 5.4 step 4): near-identical names (trigram >= 0.6) in the same city or with
-- no city on file, or the same phone. Adds open candidates only; never merges.
create or replace function public.vendor_find_duplicates(p_threshold numeric default 0.6)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  if not public.shopdb_can_approve() then raise exception 'Not allowed'; end if;
  with pairs as (
    select a.id va, b.id vb, similarity(public.vendor_norm_name(a.name), public.vendor_norm_name(b.name)) sim,
           case when a.phone_normalized is not null and a.phone_normalized = b.phone_normalized then 'same phone' else 'similar name' end reason
      from vendors a join vendors b on a.id < b.id
     where (similarity(public.vendor_norm_name(a.name), public.vendor_norm_name(b.name)) >= p_threshold
            and (a.city is null or b.city is null or lower(a.city) = lower(b.city)))
        or (a.phone_normalized is not null and a.phone_normalized = b.phone_normalized)
  )
  insert into vendor_duplicate_candidates (vendor_a, vendor_b, similarity, reason)
  select va, vb, round(sim, 2), reason from pairs
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.vendor_find_duplicates(numeric) from public, anon;
grant execute on function public.vendor_find_duplicates(numeric) to authenticated, service_role;

