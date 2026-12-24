-- Repair shop database: found by the 10-document backfill test (2026-12-24).
--   * A receipt-sourced field was rewritten whenever the next receipt printed it slightly differently
--     ("328 Center Ave" vs "328 Center Ave."), which also threw away the geocode each time. Values that differ only in
--     punctuation / case (phone: same number) now count as unchanged.
--   * is_mobile_service / is_24_7 flipped with each invoice (road call -> true, next in-shop job -> false). A receipt can
--     now set them true, never back to false (a person can still change them).
--   * A document linked to its work order's shop (backfill) but printed with a different city than that shop already has
--     is treated as another location of a chain and matched on its own (never moves the linked shop's address).
-- Body otherwise identical to 20261224050000.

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

  if v_id is not null then
    v_how := 'linked work order';
    -- A chain (Love's, TA, ...) has many locations: if the linked shop is already on file in another city, this document
    -- is a different branch -- match it on its own instead of moving the linked shop's address.
    if v_city is not null and exists (select 1 from vendors where id = v_id and city is not null and lower(city) <> lower(v_city)) then
      v_id := null; v_how := null;
    end if;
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
  if v_id is null and v_name is null then return jsonb_build_object('vendor_id', null, 'matched_by', 'no name'); end if;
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
    -- same value written differently ("328 Center Ave" / "328 Center Ave.", "(904) 232-8190" / "904-232-8190"): no change
    if f = 'phone' then
      if public.phone_e164(to_jsonb(cur) ->> f) is not distinct from public.phone_e164(newval) then continue; end if;
    elsif lower(regexp_replace(coalesce(to_jsonb(cur) ->> f, ''), '[^A-Za-z0-9]', '', 'g')) = lower(regexp_replace(newval, '[^A-Za-z0-9]', '', 'g')) then
      continue;
    end if;
    -- a shop that has done road service still offers it: a later in-shop invoice never switches mobile / 24-7 back off
    if f in ('is_mobile_service', 'is_24_7') and (to_jsonb(cur) ->> f) = 'true' and newval = 'false' then continue; end if;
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
  perform set_config('clg.vendor_pipeline', 'off', true);
  return jsonb_build_object('vendor_id', v_id, 'matched_by', v_how, 'created', v_created, 'filled', to_jsonb(filled));
end $$;
revoke all on function public.vendor_match_or_create(jsonb, text, uuid, date, text) from public, anon;
grant execute on function public.vendor_match_or_create(jsonb, text, uuid, date, text) to authenticated, service_role;
