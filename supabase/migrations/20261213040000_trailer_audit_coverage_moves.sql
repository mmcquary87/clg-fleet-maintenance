-- Trailer audit, part 2: (1) how much of the fleet the audit can actually check, (2) flags -> Next moves.
-- BACK OUT: drop function trailer_audit_coverage(), generate_trailer_moves();

-- Of the trips In Transit: whose truck isn't a CLG unit (carrier / owner-operator / brokered), whose trailer is missing or has no fresh
-- Samsara position, and which can be checked side by side. Lists the CLG-truck trailers with no GPS so the shop can fix them.
create or replace function public.trailer_audit_coverage()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_fresh int := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.fresh_minutes'), 45); r jsonb;
begin
  if not public.dispatch_can_view() then return jsonb_build_object('error', 'no_access'); end if;
  with t as (
    select a.*, tk.id as truck_unit, tk.number as truck_no, tr.id as trailer_unit, tr.number as trailer_no,
           (tk.current_lat is not null and tk.samsara_synced_at > now() - make_interval(mins => v_fresh)) as truck_fresh,
           (tr.current_lat is not null and tr.samsara_synced_at > now() - make_interval(mins => v_fresh)) as trailer_fresh
    from public.trip_trailer_assignments a
    left join public.units tk on tk.alvys_asset_id = a.truck_alvys_id
    left join public.units tr on tr.alvys_asset_id = a.trailer_alvys_id
    where a.status = 'In Transit'
  )
  select jsonb_build_object(
    'in_transit', count(*),
    'not_clg_truck', count(*) filter (where truck_unit is null),
    'clg_trucks', count(*) filter (where truck_unit is not null),
    'no_trailer_in_alvys', count(*) filter (where truck_unit is not null and trailer_alvys_id is null),
    'trailer_not_in_os', count(*) filter (where truck_unit is not null and trailer_alvys_id is not null and trailer_unit is null),
    'trailer_no_gps', count(*) filter (where truck_unit is not null and trailer_unit is not null and not trailer_fresh),
    'truck_no_gps', count(*) filter (where truck_unit is not null and not truck_fresh),
    'verifiable', count(*) filter (where truck_unit is not null and truck_fresh and trailer_unit is not null and trailer_fresh),
    'trailers_missing_gps', coalesce(jsonb_agg(distinct trailer_no) filter (where truck_unit is not null and trailer_unit is not null and not trailer_fresh), '[]'::jsonb))
  into r from t;
  return r;
end;
$$;
revoke all on function public.trailer_audit_coverage() from public, anon;
grant execute on function public.trailer_audit_coverage() to authenticated, service_role;

-- Each flag becomes an internal Next move (draft = a Teams/internal note), once per trip pair (A) or per trip per day (B).
create or replace function public.generate_trailer_moves()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare a jsonb; f jsonb; n int := 0; v_id uuid; v_today date := (now() at time zone 'America/New_York')::date;
begin
  if not (auth.role() = 'service_role' or (auth.role() = 'authenticated' and public.dispatch_can_view())) then raise exception 'Not allowed'; end if;
  a := public.trailer_audit();
  for f in select * from jsonb_array_elements(coalesce(a -> 'same_trailer_after_drop', '[]'::jsonb)) loop
    v_id := null;
    insert into public.next_moves (kind, title, why, audience, recipient_name, channel, body, priority, source, dedupe_key, related_unit)
    values ('other', 'Check the trailer on load ' || (f ->> 'next_load') || ' (truck ' || coalesce(f ->> 'truck', '?') || ')',
      'Truck ' || coalesce(f ->> 'truck', '?') || ' dropped trailer ' || coalesce(f ->> 'trailer', '?') || ' at ' || coalesce(nullif(f ->> 'drop_place', ''), 'a stop') || ' (' || (f ->> 'loading') || ', load ' || (f ->> 'first_load') ||
        '), but Alvys still lists the same trailer on its next trip, load ' || (f ->> 'next_load') || '. Confirm which trailer the driver hooked and correct Alvys.',
      'internal', 'Dispatch', 'teams',
      'Trailer check: truck ' || coalesce(f ->> 'truck', '?') || ' dropped trailer ' || coalesce(f ->> 'trailer', '?') || ' (load ' || (f ->> 'first_load') || ') but load ' || (f ->> 'next_load') ||
        ' still shows trailer ' || coalesce(f ->> 'trailer', '?') || '. Please confirm the trailer the driver actually has and fix it in Alvys.',
      1, 'rule', 'trailer-same:' || (f ->> 'trip_key'), f ->> 'truck')
    on conflict (dedupe_key) do nothing returning id into v_id;
    if v_id is not null then n := n + 1; end if;
  end loop;
  for f in select * from jsonb_array_elements(coalesce(a -> 'alvys_vs_samsara', '[]'::jsonb)) loop
    v_id := null;
    insert into public.next_moves (kind, title, why, audience, recipient_name, channel, body, priority, source, dedupe_key, related_unit)
    values ('other', 'Trailer mismatch on load ' || (f ->> 'load') || ' (truck ' || coalesce(f ->> 'truck', '?') || ')',
      'Alvys says truck ' || coalesce(f ->> 'truck', '?') || ' is pulling trailer ' || coalesce(f ->> 'alvys_trailer', '?') || ', but Samsara puts that trailer ' || (f ->> 'gap_miles') || ' miles from the truck.' ||
        case when f ->> 'samsara_trailer' is not null then ' Trailer ' || (f ->> 'samsara_trailer') || ' is right next to the truck -- likely the real one.' else '' end,
      'internal', 'Dispatch', 'teams',
      'Trailer mismatch: load ' || (f ->> 'load') || ', truck ' || coalesce(f ->> 'truck', '?') || '. Alvys: trailer ' || coalesce(f ->> 'alvys_trailer', '?') || ' (' || (f ->> 'gap_miles') || ' mi from the truck in Samsara).' ||
        case when f ->> 'samsara_trailer' is not null then ' Samsara shows trailer ' || (f ->> 'samsara_trailer') || ' with the truck.' else '' end || ' Please check with the driver and correct Alvys.',
      1, 'rule', 'trailer-gap:' || (f ->> 'trip_key') || ':' || v_today, f ->> 'truck')
    on conflict (dedupe_key) do nothing returning id into v_id;
    if v_id is not null then n := n + 1; end if;
  end loop;
  return n;
end;
$$;
revoke all on function public.generate_trailer_moves() from public, anon;
grant execute on function public.generate_trailer_moves() to authenticated, service_role;
