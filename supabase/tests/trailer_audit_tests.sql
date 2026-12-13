-- Trailer audit assertions (SQL Editor; saves nothing -- ends with an exception). Passing run ends "TRAILER AUDIT TESTS PASSED ...".
-- Inserts fake trips (and bumps unit positions to "fresh") inside the block; all of it is rolled back.
do $$
declare michael constant uuid := 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'; a jsonb; tk text; far_trl text; nm int; other uuid;
begin
  insert into trip_trailer_assignments (alvys_trip_id, load_number, status, truck_alvys_id, trailer_alvys_id, pickup_at, picked_up_at, stops) values
   ('T-A1','L-A1','Delivered','TR-FAKE-1','TL-FAKE-1', now()-interval '2 days', now()-interval '2 days', '[{"type":"Delivery","loading":"Drop&Hook","name":"Test Yard","city":"Jax","departed":"%s"}]'::jsonb),
   ('T-A2','L-A2','Dispatched','TR-FAKE-1','TL-FAKE-1', now()-interval '1 day', null, '[]'),
   ('T-B1','L-B1','Delivered','TR-FAKE-2','TL-FAKE-2', now()-interval '2 days', now()-interval '2 days', '[{"type":"Delivery","loading":"Live","name":"Dock","city":"Jax","departed":"%s"}]'::jsonb),
   ('T-B2','L-B2','Dispatched','TR-FAKE-2','TL-FAKE-2', now()-interval '1 day', null, '[]'),
   ('T-C1','L-C1','Delivered','TR-FAKE-3','TL-FAKE-3', now()-interval '2 days', now()-interval '2 days', '[{"type":"Delivery","loading":"Drop","name":"Yard","city":"Jax","departed":"%s"}]'::jsonb),
   ('T-C2','L-C2','Dispatched','TR-FAKE-3','TL-FAKE-9', now()-interval '1 day', null, '[]');
  update trip_trailer_assignments set stops = replace(stops::text, '%s', to_char(now()-interval '47 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))::jsonb where alvys_trip_id in ('T-A1','T-B1','T-C1');
  update units set samsara_synced_at = now() where alvys_asset_id is not null and current_lat is not null;
  select t.alvys_asset_id, tr.number into tk, far_trl from units t, units tr
    where t.type::text='Truck' and t.alvys_asset_id is not null and t.current_lat is not null and tr.type::text='Trailer' and tr.alvys_asset_id is not null and tr.current_lat is not null
      and haversine_miles(t.current_lat,t.current_lng,tr.current_lat,tr.current_lng) > 50 limit 1;
  select alvys_asset_id into far_trl from units where number = far_trl limit 1;
  insert into trip_trailer_assignments (alvys_trip_id, load_number, status, truck_alvys_id, trailer_alvys_id, pickup_at) values ('T-D1','L-D1','In Transit', tk, far_trl, now()-interval '3 hours');
  perform set_config('request.jwt.claims', json_build_object('sub', michael, 'role','authenticated')::text, true);
  set local role authenticated;
  a := public.trailer_audit();
  if jsonb_array_length(a->'same_trailer_after_drop') <> 1 or a->'same_trailer_after_drop'->0->>'next_load' <> 'L-A2' then raise exception 'FAILED flag A (live-unload and different-trailer controls must NOT flag): %', a->'same_trailer_after_drop'; end if;
  if not exists (select 1 from jsonb_array_elements(a->'alvys_vs_samsara') x where x->>'load' = 'L-D1') then raise exception 'FAILED flag B: %', a->'alvys_vs_samsara'; end if;
  nm := public.generate_trailer_moves();
  if nm < 2 then raise exception 'FAILED moves created: %', nm; end if;
  select id into other from profiles where role in ('mechanic','viewer','finance') limit 1;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role','authenticated')::text, true);
  set local role authenticated;
  if public.trailer_audit() ->> 'error' <> 'no_access' then raise exception 'FAILED access gate'; end if;
  reset role;
  raise exception 'TRAILER AUDIT TESTS PASSED (flag A fires once, controls do not; flag B fires; % moves created; access gate holds)', nm;
end $$;
