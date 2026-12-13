-- Trailer audit, part 3: watch the LoadingType field (Live / Hook / Drop / Drop&Hook) on every stop of every trip.
--   C  trailer changed with NO drop or hook: this trip's trailer differs from the truck's previous trip, yet the previous trip ended
--      with a Live unload and this trip starts with a Live load (Alvys shows no drop/hook, but the trailer changed).
--   D  hook with no change: this trip starts at a Hook / Drop&Hook stop, but the trailer is the same as the previous trip's and the
--      previous trip did not end with a drop (so nothing was left behind).
--   E  dropped but moved: a Drop / Drop&Hook delivery left within the last N hours, but Samsara shows that trailer far from the drop
--      stop (and Alvys has not put it on another trip), i.e. it didn't stay where Alvys says it was dropped.
--   +  a running count of stops by loading type, including stops with no loading type filled in.
-- C and D only look at trips on CLG trucks (carrier / owner-op trucks rotate trailers outside CLG's control); moves are only created for trips still Dispatched / In Transit.
-- (trailer_audit() flag A already covers "drop, then the same trailer again".) Thresholds are Dispatch rules, starting values, not confirmed.
-- Stop coordinates are stored by trailer-audit-sync from this version on (older rows have none, so E only checks drops synced after the update).
-- BACK OUT: drop function trailer_loading_audit(), generate_trailer_loading_moves(); delete from dispatch_rules where key in ('trailer_audit.drop_radius_miles','trailer_audit.drop_check_hours').

insert into public.dispatch_rules (key, category, label, value_num, value_text, unit, note, confirmed, sort_order) values
  ('trailer_audit.drop_radius_miles', 'constant', 'Trailer audit: dropped trailer should stay within', 2, null, 'miles', 'Flag E: a trailer dropped at a stop but shown farther than this from it in Samsara. Starting value -- not yet confirmed.', false, 514),
  ('trailer_audit.drop_check_hours',  'constant', 'Trailer audit: how long after a drop to check',    12, null, 'hours', 'Flag E only looks at drops this recent (later, another truck may legitimately have moved the trailer). Starting value -- not yet confirmed.', false, 515)
on conflict (key) do nothing;

create or replace function public.trailer_loading_audit()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  v_days  int := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.lookback_days'), 7);
  v_fresh int := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.fresh_minutes'), 45);
  v_rad   double precision := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.drop_radius_miles'), 2);
  v_hrs   int := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.drop_check_hours'), 12);
  v_c jsonb; v_d jsonb; v_e jsonb; v_counts jsonb;
begin
  if not public.dispatch_can_view() then return jsonb_build_object('error', 'no_access'); end if;

  -- C and D: compare each trip with the previous trip on the same truck.
  with tr as (
    select t.*,
      (select e.s from jsonb_array_elements(t.stops) with ordinality e(s, i) where e.s ->> 'type' = 'Pickup' order by e.i limit 1) as first_pu,
      (select e.s from jsonb_array_elements(t.stops) with ordinality e(s, i) where e.s ->> 'type' = 'Delivery' order by e.i desc limit 1) as last_del
    from public.trip_trailer_assignments t
    where t.truck_alvys_id is not null and t.pickup_at >= now() - make_interval(days => v_days + 3)
  ), pr as (
    select tr.*, lag(alvys_trip_id) over w as prev_trip, lag(load_number) over w as prev_load, lag(trailer_alvys_id) over w as prev_trailer, lag(last_del) over w as prev_last_del
    from tr window w as (partition by truck_alvys_id order by coalesce(picked_up_at, pickup_at))
  ), cd as (
    select pr.*,
      (pr.trailer_alvys_id is not null and pr.prev_trailer is not null and pr.trailer_alvys_id <> pr.prev_trailer
         and pr.prev_last_del ->> 'loading' = 'Live' and pr.first_pu ->> 'loading' = 'Live'
         and exists (select 1 from public.units k where k.alvys_asset_id = pr.truck_alvys_id)) as is_c,
      (pr.trailer_alvys_id is not null and pr.trailer_alvys_id = pr.prev_trailer
         and pr.first_pu ->> 'loading' in ('Hook', 'Drop&Hook') and coalesce(pr.prev_last_del ->> 'loading', '') not in ('Drop', 'Drop&Hook')
         and exists (select 1 from public.units k where k.alvys_asset_id = pr.truck_alvys_id)) as is_d
    from pr where pr.pickup_at >= now() - make_interval(days => v_days)
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'truck', (select number from public.units u where u.alvys_asset_id = cd.truck_alvys_id limit 1),
      'trailer', (select number from public.units u where u.alvys_asset_id = cd.trailer_alvys_id limit 1),
      'prev_trailer', (select number from public.units u where u.alvys_asset_id = cd.prev_trailer limit 1),
      'prev_load', cd.prev_load, 'load', cd.load_number, 'status', cd.status, 'trip_key', cd.alvys_trip_id,
      'prev_end', cd.prev_last_del ->> 'loading', 'start', cd.first_pu ->> 'loading') order by cd.pickup_at desc) filter (where cd.is_c), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object(
      'truck', (select number from public.units u where u.alvys_asset_id = cd.truck_alvys_id limit 1),
      'trailer', (select number from public.units u where u.alvys_asset_id = cd.trailer_alvys_id limit 1),
      'prev_load', cd.prev_load, 'load', cd.load_number, 'status', cd.status, 'trip_key', cd.alvys_trip_id,
      'prev_end', coalesce(cd.prev_last_del ->> 'loading', '(none)'), 'start', cd.first_pu ->> 'loading') order by cd.pickup_at desc) filter (where cd.is_d), '[]'::jsonb)
  into v_c, v_d
  from cd;

  -- E: a trailer dropped recently should still be near the drop stop in Samsara (unless Alvys has since put it on another trip).
  select coalesce(jsonb_agg(jsonb_build_object(
      'load', x.load_number, 'trailer', x.trailer_no, 'truck', x.truck_no, 'loading', x.ds ->> 'loading',
      'drop_place', concat_ws(', ', x.ds ->> 'name', x.ds ->> 'city'), 'drop_at', x.ds ->> 'departed', 'gap_miles', round(x.gap::numeric, 1), 'trip_key', x.alvys_trip_id)
    order by x.gap desc), '[]'::jsonb)
  into v_e
  from (
    select t.alvys_trip_id, t.load_number, ds.s as ds, tr.number as trailer_no,
           (select number from public.units k where k.alvys_asset_id = t.truck_alvys_id limit 1) as truck_no,
           public.haversine_miles((ds.s ->> 'lat')::double precision, (ds.s ->> 'lng')::double precision, tr.current_lat, tr.current_lng) as gap
    from public.trip_trailer_assignments t
    cross join lateral (
      select s from jsonb_array_elements(t.stops) s
      where s ->> 'type' = 'Delivery' and s ->> 'loading' in ('Drop', 'Drop&Hook') and nullif(s ->> 'departed', '') is not null and nullif(s ->> 'lat', '') is not null
      order by s ->> 'departed' desc limit 1) ds
    join public.units tr on tr.alvys_asset_id = t.trailer_alvys_id and tr.current_lat is not null and tr.samsara_synced_at > now() - make_interval(mins => v_fresh)
    where (ds.s ->> 'departed')::timestamptz > now() - make_interval(hours => v_hrs)
      and not exists (select 1 from public.trip_trailer_assignments o where o.trailer_alvys_id = t.trailer_alvys_id and o.alvys_trip_id <> t.alvys_trip_id
                      and coalesce(o.picked_up_at, o.pickup_at) > (ds.s ->> 'departed')::timestamptz)
  ) x
  where x.gap > v_rad;

  -- Running count of pickup/delivery stops by loading type (blank = not filled in).
  select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) into v_counts
  from (select coalesce(nullif(s ->> 'loading', ''), '(blank)') as k, count(*) as n
        from public.trip_trailer_assignments t, jsonb_array_elements(t.stops) s
        where t.pickup_at >= now() - make_interval(days => v_days) and s ->> 'type' in ('Pickup', 'Delivery')
        group by 1) c;

  return jsonb_build_object('refreshed_at', now(), 'changed_without_drop_hook', v_c, 'hook_same_trailer', v_d, 'dropped_but_moved', v_e, 'loading_counts', v_counts,
    'rules', jsonb_build_object('lookback_days', v_days, 'drop_radius_miles', v_rad, 'drop_check_hours', v_hrs));
end;
$$;
revoke all on function public.trailer_loading_audit() from public, anon;
grant execute on function public.trailer_loading_audit() to authenticated, service_role;

-- Each flag becomes an internal Next move, once.
create or replace function public.generate_trailer_loading_moves()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare a jsonb; f jsonb; n int := 0; v_id uuid; v_today date := (now() at time zone 'America/New_York')::date;
begin
  if not (auth.role() = 'service_role' or (auth.role() = 'authenticated' and public.dispatch_can_view())) then raise exception 'Not allowed'; end if;
  a := public.trailer_loading_audit();
  for f in select e from jsonb_array_elements(coalesce(a -> 'changed_without_drop_hook', '[]'::jsonb)) e where e ->> 'status' in ('Dispatched', 'In Transit') loop
    v_id := null;
    insert into public.next_moves (kind, title, why, audience, recipient_name, channel, body, priority, source, dedupe_key, related_unit)
    values ('other', 'Trailer changed with no drop or hook: load ' || (f ->> 'load') || ' (truck ' || coalesce(f ->> 'truck', '?') || ')',
      'Truck ' || coalesce(f ->> 'truck', '?') || ' went from trailer ' || coalesce(f ->> 'prev_trailer', '?') || ' (load ' || coalesce(f ->> 'prev_load', '?') || ') to trailer ' || coalesce(f ->> 'trailer', '?') ||
        ' (load ' || (f ->> 'load') || '), but both loads are Live, so Alvys shows no drop or hook. Fix the loading type or the trailer.',
      'internal', 'Dispatch', 'teams',
      'Trailer check: truck ' || coalesce(f ->> 'truck', '?') || ' changed trailers (' || coalesce(f ->> 'prev_trailer', '?') || ' to ' || coalesce(f ->> 'trailer', '?') || ') between loads ' || coalesce(f ->> 'prev_load', '?') || ' and ' || (f ->> 'load') || ' with no drop or hook recorded. Which trailer does the driver have, and was there a drop or hook?',
      1, 'rule', 'trailer-nodh:' || (f ->> 'trip_key'), f ->> 'truck')
    on conflict (dedupe_key) do nothing returning id into v_id;
    if v_id is not null then n := n + 1; end if;
  end loop;
  for f in select e from jsonb_array_elements(coalesce(a -> 'hook_same_trailer', '[]'::jsonb)) e where e ->> 'status' in ('Dispatched', 'In Transit') loop
    v_id := null;
    insert into public.next_moves (kind, title, why, audience, recipient_name, channel, body, priority, source, dedupe_key, related_unit)
    values ('other', 'Hook with the same trailer: load ' || (f ->> 'load') || ' (truck ' || coalesce(f ->> 'truck', '?') || ')',
      'Load ' || (f ->> 'load') || ' starts at a ' || (f ->> 'start') || ' stop, but truck ' || coalesce(f ->> 'truck', '?') || ' still has trailer ' || coalesce(f ->> 'trailer', '?') || ', the same as the previous load ' || coalesce(f ->> 'prev_load', '?') ||
        ' (which did not end with a drop). Was a trailer hooked? Fix the loading type or the trailer.',
      'internal', 'Dispatch', 'teams',
      'Trailer check: load ' || (f ->> 'load') || ' is a ' || (f ->> 'start') || ' pickup but truck ' || coalesce(f ->> 'truck', '?') || ' is still on trailer ' || coalesce(f ->> 'trailer', '?') || '. Did the driver hook a different trailer?',
      2, 'rule', 'trailer-hooksame:' || (f ->> 'trip_key'), f ->> 'truck')
    on conflict (dedupe_key) do nothing returning id into v_id;
    if v_id is not null then n := n + 1; end if;
  end loop;
  for f in select * from jsonb_array_elements(coalesce(a -> 'dropped_but_moved', '[]'::jsonb)) loop
    v_id := null;
    insert into public.next_moves (kind, title, why, audience, recipient_name, channel, body, priority, source, dedupe_key, related_unit)
    values ('other', 'Dropped trailer not where Alvys says: trailer ' || coalesce(f ->> 'trailer', '?') || ' (load ' || (f ->> 'load') || ')',
      'Alvys says trailer ' || coalesce(f ->> 'trailer', '?') || ' was dropped at ' || coalesce(nullif(f ->> 'drop_place', ''), 'a stop') || ' (' || (f ->> 'loading') || ', load ' || (f ->> 'load') || '), but Samsara shows it ' || (f ->> 'gap_miles') || ' miles away. It may have left with the truck.',
      'internal', 'Dispatch', 'teams',
      'Trailer check: trailer ' || coalesce(f ->> 'trailer', '?') || ' was recorded as dropped at ' || coalesce(nullif(f ->> 'drop_place', ''), 'a stop') || ' on load ' || (f ->> 'load') || ' but Samsara shows it ' || (f ->> 'gap_miles') || ' miles from there. Where is it?',
      1, 'rule', 'trailer-dropmoved:' || (f ->> 'trip_key') || ':' || v_today, f ->> 'truck')
    on conflict (dedupe_key) do nothing returning id into v_id;
    if v_id is not null then n := n + 1; end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.generate_trailer_loading_moves() from public, anon;
grant execute on function public.generate_trailer_loading_moves() to authenticated, service_role;
