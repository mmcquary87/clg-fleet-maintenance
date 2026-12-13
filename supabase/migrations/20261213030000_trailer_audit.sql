-- Trailer audit agent: watch Alvys and Samsara side by side and flag where they disagree. READ-ONLY on both systems.
--
-- Alvys side: trip_trailer_assignments (one row per trip: which truck + trailer Alvys says, with its stops incl. LoadingType and
-- arrived/departed). Filled every 20 minutes by the trailer-audit-sync edge function.
-- Samsara side: units.current_lat/lng for trucks and trailers (samsara-sync, every 15 min).
--
-- Flag A -- SAME TRAILER AFTER A DROP: a truck's trip ended at a stop loaded Drop or Drop&Hook (and the truck left), yet the
--   truck's NEXT trip in Alvys still lists the same trailer. After a drop-and-hook the trailer should change, so dispatch
--   probably didn't update the trailer in Alvys (or the hook didn't happen).
-- Flag B -- ALVYS VS SAMSARA: a trip is In Transit, but the Samsara position of the trailer Alvys assigned is more than
--   trailer_audit.max_gap_miles from the truck. If another trailer sits right next to the truck, it is shown as the likely real one.
-- Can't-verify count: trips whose truck or trailer has no fresh Samsara position.
--
-- Thresholds are Dispatch rules (starting values, NOT confirmed): trailer_audit.max_gap_miles = 2, trailer_audit.near_miles = 0.3,
-- trailer_audit.fresh_minutes = 45, trailer_audit.lookback_days = 7.
--
-- BACK OUT: select cron.unschedule('trailer-audit-sync'); drop function trailer_audit(), run_trailer_audit_sync(), haversine_miles(...);
--   drop table trip_trailer_assignments; delete from agents where key='clg-trailer-audit'; delete from dispatch_rules where key like 'trailer_audit.%';

insert into public.dispatch_rules (key, category, label, value_num, value_text, unit, note, confirmed, sort_order) values
  ('trailer_audit.max_gap_miles', 'constant', 'Trailer audit: max truck-to-trailer distance', 2, null, 'miles', 'In Transit trip whose Alvys trailer is farther than this from the truck in Samsara is flagged. Starting value -- not yet confirmed.', false, 510),
  ('trailer_audit.near_miles',    'constant', 'Trailer audit: "next to the truck" distance',   0.3, null, 'miles', 'A different trailer within this distance of the truck is shown as the likely real trailer. Starting value -- not yet confirmed.', false, 511),
  ('trailer_audit.fresh_minutes', 'constant', 'Trailer audit: Samsara position must be newer than', 45, null, 'minutes', 'Older positions are counted as "can''t verify", not flagged. Starting value -- not yet confirmed.', false, 512),
  ('trailer_audit.lookback_days', 'constant', 'Trailer audit: look-back',                      7, null, 'days', 'How far back to compare Alvys trips. Starting value -- not yet confirmed.', false, 513)
on conflict (key) do nothing;

create table if not exists public.trip_trailer_assignments (
  alvys_trip_id    text primary key,
  trip_number      text,
  load_number      text,
  status           text,
  truck_alvys_id   text,
  trailer_alvys_id text,
  driver_alvys_id  text,
  pickup_at        timestamptz,
  delivery_at      timestamptz,
  picked_up_at     timestamptz,
  delivered_at     timestamptz,
  stops            jsonb,                       -- [{type, loading, name, city, state, arrived, departed}]
  synced_at        timestamptz not null default now()
);
create index if not exists tta_truck_idx on public.trip_trailer_assignments (truck_alvys_id, pickup_at);
alter table public.trip_trailer_assignments enable row level security;
drop policy if exists tta_select on public.trip_trailer_assignments;
create policy tta_select on public.trip_trailer_assignments for select using (public.dispatch_can_view());
revoke all on public.trip_trailer_assignments from anon;
revoke insert, update, delete on public.trip_trailer_assignments from authenticated;
grant select on public.trip_trailer_assignments to authenticated;

create or replace function public.haversine_miles(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision
language sql
immutable
as $$
  select 3958.8 * 2 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

create or replace function public.trailer_audit()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  v_gap   double precision := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.max_gap_miles'), 2);
  v_near  double precision := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.near_miles'), 0.3);
  v_fresh int := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.fresh_minutes'), 45);
  v_days  int := coalesce((select value_num from public.dispatch_rules where key = 'trailer_audit.lookback_days'), 7);
  v_same jsonb; v_mismatch jsonb; v_unver int; v_asof timestamptz; v_trips int;
begin
  if not public.dispatch_can_view() then return jsonb_build_object('error', 'no_access'); end if;

  -- Flag A: same trailer on the next trip after a Drop / Drop&Hook delivery.
  with ordered as (
    select t.*, lead(alvys_trip_id) over w as next_trip, lead(load_number) over w as next_load, lead(trailer_alvys_id) over w as next_trailer,
           lead(status) over w as next_status, lead(coalesce(picked_up_at, pickup_at)) over w as next_start
    from public.trip_trailer_assignments t
    where t.truck_alvys_id is not null and t.trailer_alvys_id is not null and t.pickup_at >= now() - make_interval(days => v_days)
    window w as (partition by t.truck_alvys_id order by coalesce(t.picked_up_at, t.pickup_at))
  ), dropped as (
    select o.*, (select s from jsonb_array_elements(o.stops) s
                 where s ->> 'type' = 'Delivery' and s ->> 'loading' in ('Drop', 'Drop&Hook') and nullif(s ->> 'departed', '') is not null
                 order by s ->> 'departed' desc limit 1) as drop_stop
    from ordered o
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'truck', (select number from public.units u where u.alvys_asset_id = d.truck_alvys_id limit 1),
      'trailer', (select number from public.units u where u.alvys_asset_id = d.trailer_alvys_id limit 1),
      'first_load', d.load_number, 'next_load', d.next_load, 'next_status', d.next_status,
      'drop_at', d.drop_stop ->> 'departed', 'drop_place', concat_ws(', ', d.drop_stop ->> 'name', d.drop_stop ->> 'city'),
      'loading', d.drop_stop ->> 'loading', 'trip_key', d.alvys_trip_id || '>' || d.next_trip) order by d.drop_stop ->> 'departed' desc), '[]'::jsonb)
  into v_same
  from dropped d
  where d.next_trailer = d.trailer_alvys_id and d.drop_stop is not null and d.next_start >= (d.drop_stop ->> 'departed')::timestamptz - interval '1 hour';

  -- Flag B: Alvys trailer vs Samsara position of the truck, for trips In Transit.
  with fresh as (
    select u.id, u.number, u.type::text as type, u.alvys_asset_id, u.current_lat, u.current_lng
    from public.units u
    where u.current_lat is not null and u.current_lng is not null and u.samsara_synced_at > now() - make_interval(mins => v_fresh)
  ), pairs as (
    select t.load_number, t.alvys_trip_id, tk.number as truck, tk.id as truck_id, tk.current_lat as tlat, tk.current_lng as tlng,
           tr.number as trailer, tr.current_lat as rlat, tr.current_lng as rlng,
           public.haversine_miles(tk.current_lat, tk.current_lng, tr.current_lat, tr.current_lng) as gap
    from public.trip_trailer_assignments t
    join fresh tk on tk.alvys_asset_id = t.truck_alvys_id
    join fresh tr on tr.alvys_asset_id = t.trailer_alvys_id
    where t.status = 'In Transit'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'load', p.load_number, 'truck', p.truck, 'alvys_trailer', p.trailer, 'gap_miles', round(p.gap::numeric, 1),
      'samsara_trailer', (select f.number from fresh f where f.type = 'Trailer' and f.number <> p.trailer
                          and public.haversine_miles(p.tlat, p.tlng, f.current_lat, f.current_lng) <= v_near
                          order by public.haversine_miles(p.tlat, p.tlng, f.current_lat, f.current_lng) limit 1),
      'trip_key', p.alvys_trip_id) order by p.gap desc), '[]'::jsonb)
  into v_mismatch
  from pairs p where p.gap > v_gap;

  select count(*) into v_trips from public.trip_trailer_assignments where status = 'In Transit';
  select count(*) into v_unver from public.trip_trailer_assignments t
  where t.status = 'In Transit' and not (
    exists (select 1 from public.units u where u.alvys_asset_id = t.truck_alvys_id and u.current_lat is not null and u.samsara_synced_at > now() - make_interval(mins => v_fresh))
    and exists (select 1 from public.units u where u.alvys_asset_id = t.trailer_alvys_id and u.current_lat is not null and u.samsara_synced_at > now() - make_interval(mins => v_fresh)));
  select max(synced_at) into v_asof from public.trip_trailer_assignments;

  return jsonb_build_object('refreshed_at', now(), 'alvys_as_of', v_asof, 'in_transit_trips', v_trips, 'cannot_verify', v_unver,
    'same_trailer_after_drop', v_same, 'alvys_vs_samsara', v_mismatch,
    'rules', jsonb_build_object('max_gap_miles', v_gap, 'near_miles', v_near, 'fresh_minutes', v_fresh, 'lookback_days', v_days));
end;
$$;
revoke all on function public.trailer_audit() from public, anon;
grant execute on function public.trailer_audit() to authenticated, service_role;

-- The agent: registered so the Brain and the team can see who works this and when it last ran.
insert into public.agents (key, department, entity, file_path, runs_in, schedule, last_status, owner) values
  ('clg-trailer-audit', 'dispatch_fleet', 'clg_transportation', 'supabase/functions/trailer-audit-sync/index.ts', 'clg_os', 'every 20 minutes', 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454')
on conflict (key) do nothing;

create or replace function public.run_trailer_audit_sync()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare rid bigint;
begin
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/trailer-audit-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb, timeout_milliseconds := 60000) into rid;
  return rid;
end;
$$;
revoke all on function public.run_trailer_audit_sync() from public, anon, authenticated;
grant execute on function public.run_trailer_audit_sync() to service_role;

select cron.unschedule('trailer-audit-sync') where exists (select 1 from cron.job where jobname = 'trailer-audit-sync');
select cron.schedule('trailer-audit-sync', '7,27,47 * * * *', $cron$select public.run_trailer_audit_sync();$cron$);
