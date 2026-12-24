-- Breakdown recommendations: clearer one-line reasons (found reviewing live results): "usually same-day" instead of
-- "usually 0.0 days turnaround", and "has done 2 jobs for us in Tires" instead of "2 tires jobs". Body otherwise identical
-- to 20261224100000.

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
            case when coalesce(job_count, 0) > 0 then format('%s mi away, has done %s job%s for us in %s', round(miles::numeric), job_count, case when job_count = 1 then '' else 's' end, p_category)
                 when does_tow and not v_can_move then format('%s mi away, tows for us', round(miles::numeric))
                 when does_general then format('%s mi away, does general repair for us (nothing in %s yet)', round(miles::numeric), p_category)
                 else format('%s mi away, mobile service', round(miles::numeric)) end,
            case when avg_turnaround_days is null then null
                 when avg_turnaround_days < 0.5 then 'usually same-day'
                 else format('usually %s day%s turnaround', round(avg_turnaround_days::numeric, 1), case when round(avg_turnaround_days::numeric, 1) = 1 then '' else 's' end) end,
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

