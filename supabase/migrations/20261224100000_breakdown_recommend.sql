-- Repair shop database step 6: breakdown shop recommendations (spec 6). Advice only -- nothing is sent, called or
-- dispatched; the dispatcher picks. Every run is saved to breakdown_recommendations.
--
-- breakdown_recommend(unit, category, can_move, [lat, lng], [work_order], [driver_id]):
--   location = the given point (manual) or the unit's Samsara position; flagged stale after location_stale_minutes.
--   candidates = ACTIVE shops with coordinates within radius_mi (then radius_expand_mi if fewer than max_results) that
--     have done this category, or General Repair for a mechanical category, or Tow / mobile service when the truck can't
--     move. do_not_use and pending_review shops are never offered. Stats come from non-voided work orders only.
--   score (each 0-1, weights from settings): distance 1 - mi/radius; experience min(jobs/10, 1); cost
--     1 - clamp(median/fleet median - 0.5, 0, 1); speed 1 - clamp(avg days/fleet p90, 0, 1); repeat 1 - repeat rate;
--     recency 1 if used within recency_window_months. No history -> 0.5 for cost / speed / repeat. + mobile_bonus for a
--     mobile shop when the truck can't move. Under limited_history_min_jobs -> "Limited history" badge.
-- breakdown_choose(reco, vendor, create_work_order): records the choice; puts the shop on the linked work order when
--   that order has no vendor yet, or opens a new work order (status Open) when asked. Never overwrites a vendor already
--   on a work order.

create or replace function public.breakdown_recommend(
  p_unit uuid, p_category public.wo_category, p_can_move boolean default null,
  p_lat numeric default null, p_lng numeric default null, p_work_order uuid default null, p_driver_id text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  u record;
  v_lat numeric; v_lng numeric; v_loc_src text; v_loc_at timestamptz; v_stale boolean;
  v_can_move boolean;
  r1 numeric := coalesce((vendor_reco_setting('radius_mi'))::text::numeric, 50);
  r2 numeric := coalesce((vendor_reco_setting('radius_expand_mi'))::text::numeric, 100);
  n_max int := coalesce((vendor_reco_setting('max_results'))::text::int, 3);
  w jsonb := coalesce(vendor_reco_setting('weights'), '{"distance":0.35,"speed":0.20,"cost":0.15,"experience":0.15,"repeat":0.10,"recency":0.05}'::jsonb);
  bonus numeric := coalesce((vendor_reco_setting('mobile_bonus'))::text::numeric, 0.15);
  min_jobs int := coalesce((vendor_reco_setting('limited_history_min_jobs'))::text::int, 2);
  rec_months int := coalesce((vendor_reco_setting('recency_window_months'))::text::int, 12);
  stale_min int := coalesce((vendor_reco_setting('location_stale_minutes'))::text::int, 30);
  mechanical boolean := p_category not in ('Tires', 'Detailing / Cleaning', 'DOT Inspection', 'Mid-Trip Inspection', 'Tow', 'Additives / Fluids');
  radius numeric; results jsonb; n_found int; v_id uuid; pending jsonb;
  b record;
begin
  if not public.shopdb_can_recommend() then raise exception 'Not allowed to run shop recommendations'; end if;
  select id, number, current_lat, current_lng, current_location, samsara_synced_at, can_move_load, driver_name into u from units where id = p_unit;
  if not found then raise exception 'Unit not found'; end if;
  if p_lat is not null and p_lng is not null then
    v_lat := p_lat; v_lng := p_lng; v_loc_src := 'manual'; v_loc_at := now(); v_stale := false;
  else
    v_lat := u.current_lat; v_lng := u.current_lng; v_loc_src := 'samsara'; v_loc_at := u.samsara_synced_at;
    v_stale := v_loc_at is null or v_loc_at < now() - make_interval(mins => stale_min);
  end if;
  if v_lat is null or v_lng is null then raise exception 'No location for this truck -- enter one by hand'; end if;
  v_can_move := coalesce(p_can_move, u.can_move_load, true);
  select fleet_median_cost, fleet_p90_turnaround_days into b from vendor_category_benchmarks_mv where category = p_category;

  for radius in select unnest(array[r1, r2]) loop
    with cand as (
      select v.id, v.name, v.phone, v.street, v.city, v.state, v.zip, v.lat, v.lng, v.geocode_quality, v.location_source,
             v.is_mobile_service, v.is_24_7, v.last_used_at,
             3958.8 * 2 * asin(sqrt(least(1, sin(radians((v.lat - v_lat) / 2)) ^ 2
               + cos(radians(v_lat)) * cos(radians(v.lat)) * sin(radians((v.lng - v_lng) / 2)) ^ 2))) as miles,
             c.job_count, c.median_cost, c.avg_turnaround_days, c.repeat_repair_rate, c.last_job_date,
             (select coalesce(sum(job_count), 0) from vendor_capabilities_mv x where x.vendor_id = v.id) as all_jobs,
             exists (select 1 from vendor_capabilities_mv x where x.vendor_id = v.id and x.category = 'General Repair') as does_general,
             exists (select 1 from vendor_capabilities_mv x where x.vendor_id = v.id and x.category = 'Tow') as does_tow
        from vendors v
        left join vendor_capabilities_mv c on c.vendor_id = v.id and c.category = p_category
       where v.status = 'active' and v.lat is not null and v.lng is not null
    ), eligible as (
      select * from cand
       where miles <= radius
         and (coalesce(job_count, 0) > 0
              or (mechanical and does_general)
              or (not v_can_move and (does_tow or coalesce(is_mobile_service, false))))
    ), scored as (
      select e.*,
        greatest(0, 1 - miles / radius) as s_distance,
        least(coalesce(job_count, 0) / 10.0, 1) as s_experience,
        case when median_cost is null or coalesce(b.fleet_median_cost, 0) = 0 then 0.5
             else 1 - least(greatest(median_cost / b.fleet_median_cost - 0.5, 0), 1) end as s_cost,
        case when avg_turnaround_days is null then 0.5
             when coalesce(b.fleet_p90_turnaround_days, 0) = 0 then case when avg_turnaround_days = 0 then 1 else 0.5 end
             else 1 - least(greatest(avg_turnaround_days / b.fleet_p90_turnaround_days, 0), 1) end as s_speed,
        case when repeat_repair_rate is null then 0.5 else 1 - repeat_repair_rate end as s_repeat,
        case when coalesce(last_job_date, last_used_at) >= current_date - make_interval(months => rec_months) then 1 else 0 end as s_recency
      from eligible e
    ), totals as (
      select s.*,
        round((s_distance * coalesce((w ->> 'distance')::numeric, 0.35) + s_speed * coalesce((w ->> 'speed')::numeric, 0.20)
             + s_cost * coalesce((w ->> 'cost')::numeric, 0.15) + s_experience * coalesce((w ->> 'experience')::numeric, 0.15)
             + s_repeat * coalesce((w ->> 'repeat')::numeric, 0.10) + s_recency * coalesce((w ->> 'recency')::numeric, 0.05)
             + case when not v_can_move and coalesce(is_mobile_service, false) then bonus else 0 end)::numeric, 3) as total
      from scored s
    )
    select count(*), coalesce(jsonb_agg(row_json order by total desc, miles), '[]'::jsonb)
      into n_found, results
      from (
        select total, miles, jsonb_build_object(
          'rank', row_number() over (order by total desc, miles),
          'vendor_id', id, 'name', name, 'phone', phone,
          'address', concat_ws(', ', street, city, nullif(concat_ws(' ', state, zip), '')),
          'lat', lat, 'lng', lng,
          'miles', round(miles::numeric, 1),
          'drive_minutes', round(miles * 1.2 / 50 * 60),
          'approx_location', geocode_quality = 'city' or location_source = 'gps_inferred',
          'location_quality', geocode_quality, 'location_source', location_source,
          'badges', to_jsonb(array_remove(array[
             case when coalesce(is_mobile_service, false) then 'Mobile' end,
             case when coalesce(is_24_7, false) then '24/7' end,
             case when coalesce(job_count, 0) < min_jobs then 'Limited history' end], null)),
          'jobs_in_category', coalesce(job_count, 0), 'all_jobs', all_jobs,
          'median_cost', round(median_cost::numeric), 'fleet_median_cost', round(b.fleet_median_cost::numeric),
          'avg_turnaround_days', round(avg_turnaround_days::numeric, 1),
          'repeat_repair_rate', round(repeat_repair_rate::numeric, 2),
          'last_used', coalesce(last_job_date, last_used_at),
          'scores', jsonb_build_object('distance', round(s_distance::numeric, 2), 'speed', round(s_speed::numeric, 2), 'cost', round(s_cost::numeric, 2),
                                       'experience', round(s_experience::numeric, 2), 'repeat', round(s_repeat::numeric, 2), 'recency', s_recency,
                                       'mobile_bonus', case when not v_can_move and coalesce(is_mobile_service, false) then bonus else 0 end),
          'total', total,
          'reason', concat_ws('; ',
            case when coalesce(job_count, 0) > 0 then format('%s mi away, has done %s %s job%s for us', round(miles::numeric), job_count, lower(p_category::text), case when job_count = 1 then '' else 's' end)
                 when does_tow and not v_can_move then format('%s mi away, tows for us', round(miles::numeric))
                 when does_general then format('%s mi away, does general repair for us (no %s jobs yet)', round(miles::numeric), lower(p_category::text))
                 else format('%s mi away, mobile service', round(miles::numeric)) end,
            case when avg_turnaround_days is not null then format('usually %s day%s turnaround', round(avg_turnaround_days::numeric, 1), case when round(avg_turnaround_days::numeric, 1) = 1 then '' else 's' end) end,
            case when median_cost is not null and coalesce(b.fleet_median_cost, 0) > 0 then format('median $%s vs fleet $%s', round(median_cost::numeric), round(b.fleet_median_cost::numeric)) end,
            case when not v_can_move and coalesce(is_mobile_service, false) then 'comes to the truck' end)
        ) as row_json
        from totals
      ) x;
    exit when n_found >= n_max or radius = r2;
  end loop;

  results := coalesce((select jsonb_agg(e) from (select e from jsonb_array_elements(results) e limit n_max) t), '[]'::jsonb);

  -- spec 6.2 step 4: online lookup only when enabled (it is off: no maps account yet) -- nothing external is called here.
  pending := jsonb_build_object('online_lookup', coalesce((vendor_reco_setting('online_lookup_enabled'))::text, 'false'));

  insert into breakdown_recommendations (unit_id, driver_id, work_order_id, issue_category, truck_lat, truck_lng, location_source,
                                         truck_can_move, radius_used_mi, results)
  values (p_unit, p_driver_id, p_work_order, p_category, v_lat, v_lng, v_loc_src, v_can_move, radius, results)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'unit', u.number, 'category', p_category, 'truck_can_move', v_can_move,
    'location', jsonb_build_object('lat', v_lat, 'lng', v_lng, 'source', v_loc_src, 'as_of', v_loc_at, 'stale', v_stale, 'label', u.current_location),
    'radius_used_mi', radius, 'expanded', radius = r2 and r2 <> r1, 'found', n_found, 'results', results,
    'settings_pending', (select coalesce(jsonb_agg(key), '[]'::jsonb) from vendor_reco_settings where status = 'pending'),
    'online', pending);
end $$;
revoke all on function public.breakdown_recommend(uuid, public.wo_category, boolean, numeric, numeric, uuid, text) from public, anon;
grant execute on function public.breakdown_recommend(uuid, public.wo_category, boolean, numeric, numeric, uuid, text) to authenticated;

create or replace function public.breakdown_choose(p_reco uuid, p_vendor uuid, p_create_work_order boolean default false, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r breakdown_recommendations%rowtype; v_who text; v_rank int; v_wo uuid; v_linked text := 'none';
begin
  if not public.shopdb_can_recommend() then raise exception 'Not allowed'; end if;
  select * into r from breakdown_recommendations where id = p_reco for update;
  if not found then raise exception 'Recommendation not found'; end if;
  if not exists (select 1 from vendors where id = p_vendor and status <> 'do_not_use') then raise exception 'That shop is marked do-not-use'; end if;
  v_who := coalesce((select nullif(btrim(full_name), '') from profiles where id = auth.uid()), 'unknown');
  select (e ->> 'rank')::int into v_rank from jsonb_array_elements(r.results) e where e ->> 'vendor_id' = p_vendor::text;
  v_wo := r.work_order_id;
  if v_wo is not null then
    update work_orders set vendor_id = p_vendor where id = v_wo and vendor_id is null;
    v_linked := case when found then 'vendor set on work order' else 'work order already had a vendor -- left as is' end;
  elsif p_create_work_order then
    insert into work_orders (unit_id, category, vendor_id, status, severity, complaint, date_opened, source, intake_source)
    values (r.unit_id, r.issue_category, p_vendor, 'Open', case when r.truck_can_move then 'Urgent' else 'Unit down' end,
            'Breakdown -- ' || r.issue_category || coalesce(' -- ' || nullif(btrim(p_note), ''), ''), current_date, 'manual', 'manual')
    returning id into v_wo;
    v_linked := 'work order opened';
  end if;
  update breakdown_recommendations set chosen_vendor_id = p_vendor, chosen_rank = v_rank, chosen_at = now(), chosen_by = v_who,
    outcome_note = coalesce(nullif(btrim(p_note), ''), outcome_note), work_order_id = v_wo
  where id = p_reco;
  update vendors set last_used_at = greatest(coalesce(last_used_at, current_date), current_date) where id = p_vendor;
  return jsonb_build_object('work_order_id', v_wo, 'rank', v_rank, 'work_order', v_linked);
end $$;
revoke all on function public.breakdown_choose(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.breakdown_choose(uuid, uuid, boolean, text) to authenticated;
