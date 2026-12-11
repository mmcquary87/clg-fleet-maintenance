-- Device inventory: ELDs (tractor gateways), asset gateways (trailers) and trailer interior sensors.
--
-- One row per physical device (devices): serial, model, status (in stock / installed / defective / returned / lost /
-- retired), where it is when it isn't on a unit (location), and which unit it is on now. Every install / move /
-- removal is kept in device_assignments (full unit history) and every change in device_events (audit trail).
--
-- All writes go through the device_* functions below (they check the caller's role, validate the unit type --
-- ELDs go on tractors, gateways and sensors on trailers -- allow one ELD and one asset gateway per unit, and write
-- the history). The app can read but not write the tables directly; the Samsara import (service role) fills in
-- devices Samsara already knows about and records what Samsara reports (health, last seen, which unit) next to
-- what CLG OS says, without overriding it.
--
-- BACK OUT: drop view device_inventory_v, device_assignment_history_v; drop function device_* (7), actor_name,
--   can_manage_devices; drop table device_events, device_assignments, devices.

create or replace function public.actor_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select nullif(btrim(p.full_name), '') from public.profiles p where p.id = auth.uid()),
    (select u.email from auth.users u where u.id = auth.uid()),
    'system');
$$;
revoke all on function public.actor_name() from public, anon;
grant execute on function public.actor_name() to authenticated, service_role;

-- Who may add / assign / remove devices: the people who handle equipment.
create or replace function public.can_manage_devices()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is null
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'dispatcher', 'mechanic', 'operations', 'safety'));
$$;
revoke all on function public.can_manage_devices() from public, anon;
grant execute on function public.can_manage_devices() to authenticated, service_role;

create table if not exists public.devices (
  id                  uuid primary key default gen_random_uuid(),
  kind                text not null check (kind in ('eld', 'asset_gateway', 'trailer_sensor')),
  serial_number       text not null,
  model               text,
  status              text not null default 'in_stock' check (status in ('in_stock', 'installed', 'defective', 'returned', 'lost', 'retired')),
  assigned_unit_id    uuid references public.units(id),
  location            text,                    -- where it physically is when not on a unit (shop, office, with a driver ...)
  notes               text,
  source              text not null default 'manual' check (source in ('manual', 'samsara')),
  samsara_unit_id     uuid references public.units(id), -- the unit Samsara says it is on (compare with assigned_unit_id)
  samsara_health      text,
  samsara_last_seen   timestamptz,
  samsara_synced_at   timestamptz,
  created_by          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint device_installed_has_unit check ((status = 'installed') = (assigned_unit_id is not null))
);
-- A serial is unique however it is typed (dashes / case ignored).
create unique index if not exists devices_serial_uniq on public.devices (upper(regexp_replace(serial_number, '[^A-Za-z0-9]', '', 'g')));
-- One ELD and one asset gateway per unit (several interior sensors per trailer are fine).
create unique index if not exists devices_one_per_unit on public.devices (assigned_unit_id, kind)
  where status = 'installed' and kind in ('eld', 'asset_gateway');
create index if not exists devices_unit_idx on public.devices (assigned_unit_id);
create index if not exists devices_kind_status_idx on public.devices (kind, status);

create table if not exists public.device_assignments (
  id            uuid primary key default gen_random_uuid(),
  device_id     uuid not null references public.devices(id) on delete cascade,
  unit_id       uuid not null references public.units(id),
  assigned_at   timestamptz not null default now(),
  removed_at    timestamptz,
  assigned_by   text,
  removed_by    text,
  note          text,
  removal_note  text
);
create index if not exists device_assignments_device_idx on public.device_assignments (device_id, assigned_at desc);
create index if not exists device_assignments_unit_idx on public.device_assignments (unit_id, assigned_at desc);
create unique index if not exists device_assignments_one_open on public.device_assignments (device_id) where removed_at is null;

create table if not exists public.device_events (
  id         uuid primary key default gen_random_uuid(),
  device_id  uuid not null references public.devices(id) on delete cascade,
  at         timestamptz not null default now(),
  by_name    text,
  event      text not null,   -- added | installed | moved | removed | status | location | note
  detail     text
);
create index if not exists device_events_device_idx on public.device_events (device_id, at desc);

alter table public.devices enable row level security;
alter table public.device_assignments enable row level security;
alter table public.device_events enable row level security;
drop policy if exists devices_select on public.devices;
create policy devices_select on public.devices for select using (auth.role() = 'authenticated');
drop policy if exists device_assignments_select on public.device_assignments;
create policy device_assignments_select on public.device_assignments for select using (auth.role() = 'authenticated');
drop policy if exists device_events_select on public.device_events;
create policy device_events_select on public.device_events for select using (auth.role() = 'authenticated');
revoke all on public.devices, public.device_assignments, public.device_events from anon;
grant select on public.devices, public.device_assignments, public.device_events to authenticated;

create or replace view public.device_inventory_v as
select
  d.id, d.kind, d.serial_number, d.model, d.status, d.location, d.notes, d.source,
  d.assigned_unit_id, u.number as unit_number, u.type::text as unit_type,
  (select a.assigned_at from public.device_assignments a where a.device_id = d.id and a.removed_at is null limit 1) as installed_at,
  d.samsara_unit_id, su.number as samsara_unit_number, d.samsara_health, d.samsara_last_seen, d.samsara_synced_at,
  d.created_by, d.created_at, d.updated_at
from public.devices d
left join public.units u on u.id = d.assigned_unit_id
left join public.units su on su.id = d.samsara_unit_id
where auth.role() = 'authenticated';

create or replace view public.device_assignment_history_v as
select
  a.id, a.device_id, d.kind, d.serial_number, d.model,
  a.unit_id, u.number as unit_number, u.type::text as unit_type,
  a.assigned_at, a.removed_at, a.assigned_by, a.removed_by, a.note, a.removal_note
from public.device_assignments a
join public.devices d on d.id = a.device_id
join public.units u on u.id = a.unit_id
where auth.role() = 'authenticated';
revoke all on public.device_inventory_v, public.device_assignment_history_v from anon;
grant select on public.device_inventory_v, public.device_assignment_history_v to authenticated;

-- ---- writes ---------------------------------------------------------------------------------------------------

create or replace function public.device_add(p_kind text, p_serial text, p_model text default null, p_location text default null, p_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid; v_serial text := btrim(p_serial);
begin
  if not public.can_manage_devices() then raise exception 'Not allowed to manage devices'; end if;
  if coalesce(v_serial, '') = '' then raise exception 'Serial number is required'; end if;
  if exists (select 1 from public.devices where upper(regexp_replace(serial_number, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(v_serial, '[^A-Za-z0-9]', '', 'g'))) then
    raise exception 'Serial % is already in the inventory', v_serial;
  end if;
  insert into public.devices (kind, serial_number, model, status, location, notes, created_by)
  values (p_kind, v_serial, nullif(btrim(p_model), ''), 'in_stock', nullif(btrim(p_location), ''), nullif(btrim(p_notes), ''), public.actor_name())
  returning id into v_id;
  insert into public.device_events (device_id, by_name, event, detail) values (v_id, public.actor_name(), 'added', 'Added to inventory' || coalesce(' at ' || nullif(btrim(p_location), ''), ''));
  return v_id;
end;
$$;

-- Receive a batch (paste a list of serials): returns how many were added and which were skipped as duplicates.
create or replace function public.device_add_many(p_kind text, p_serials text[], p_model text default null, p_location text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare s text; added int := 0; skipped text[] := '{}';
begin
  if not public.can_manage_devices() then raise exception 'Not allowed to manage devices'; end if;
  foreach s in array p_serials loop
    s := btrim(s);
    continue when s = '';
    begin
      perform public.device_add(p_kind, s, p_model, p_location, null);
      added := added + 1;
    exception when others then
      skipped := skipped || s;
    end;
  end loop;
  return jsonb_build_object('added', added, 'skipped', to_jsonb(skipped));
end;
$$;

create or replace function public.device_assign(p_device_id uuid, p_unit_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare d public.devices%rowtype; u public.units%rowtype; who text := public.actor_name(); clash public.devices%rowtype;
begin
  if not public.can_manage_devices() then raise exception 'Not allowed to manage devices'; end if;
  select * into d from public.devices where id = p_device_id for update;
  if not found then raise exception 'Device not found'; end if;
  select * into u from public.units where id = p_unit_id;
  if not found then raise exception 'Unit not found'; end if;
  if d.status in ('lost', 'retired') then raise exception 'A % device can''t be installed', d.status; end if;
  if d.kind = 'eld' and u.type::text <> 'Truck' then raise exception 'ELDs go on tractors, but unit % is a %', u.number, u.type; end if;
  if d.kind in ('asset_gateway', 'trailer_sensor') and u.type::text <> 'Trailer' then raise exception 'This device goes on a trailer, but unit % is a %', u.number, u.type; end if;
  if d.status = 'installed' and d.assigned_unit_id = p_unit_id then raise exception 'Already installed on unit %', u.number; end if;
  if d.kind in ('eld', 'asset_gateway') then
    select * into clash from public.devices x where x.assigned_unit_id = p_unit_id and x.kind = d.kind and x.status = 'installed' and x.id <> d.id limit 1;
    if found then raise exception 'Unit % already has % (serial %). Remove it first.', u.number, case d.kind when 'eld' then 'an ELD' else 'an asset gateway' end, clash.serial_number; end if;
  end if;

  if d.status = 'installed' then  -- a move: close the open assignment
    update public.device_assignments set removed_at = now(), removed_by = who, removal_note = coalesce(nullif(btrim(p_note), ''), 'Moved to unit ' || u.number)
      where device_id = d.id and removed_at is null;
  end if;
  insert into public.device_assignments (device_id, unit_id, assigned_by, note) values (d.id, p_unit_id, who, nullif(btrim(p_note), ''));
  update public.devices set status = 'installed', assigned_unit_id = p_unit_id, location = null, updated_at = now() where id = d.id;
  insert into public.device_events (device_id, by_name, event, detail)
    values (d.id, who, case when d.status = 'installed' then 'moved' else 'installed' end,
            case when d.status = 'installed' then 'Moved to unit ' else 'Installed on unit ' end || u.number || coalesce(' — ' || nullif(btrim(p_note), ''), ''));
end;
$$;

create or replace function public.device_unassign(p_device_id uuid, p_new_status text default 'in_stock', p_location text default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare d public.devices%rowtype; un text; who text := public.actor_name();
begin
  if not public.can_manage_devices() then raise exception 'Not allowed to manage devices'; end if;
  if p_new_status not in ('in_stock', 'defective', 'returned', 'lost', 'retired') then raise exception 'Invalid status %', p_new_status; end if;
  select * into d from public.devices where id = p_device_id for update;
  if not found then raise exception 'Device not found'; end if;
  if d.status <> 'installed' then raise exception 'Device isn''t installed on a unit'; end if;
  select number into un from public.units where id = d.assigned_unit_id;
  update public.device_assignments set removed_at = now(), removed_by = who, removal_note = nullif(btrim(p_note), '')
    where device_id = d.id and removed_at is null;
  update public.devices set status = p_new_status, assigned_unit_id = null, location = nullif(btrim(p_location), ''), updated_at = now() where id = d.id;
  insert into public.device_events (device_id, by_name, event, detail)
    values (d.id, who, 'removed', 'Removed from unit ' || coalesce(un, '?') || ' — now ' || replace(p_new_status, '_', ' ')
            || coalesce(' at ' || nullif(btrim(p_location), ''), '') || coalesce(' — ' || nullif(btrim(p_note), ''), ''));
end;
$$;

-- Edit an un-installed device (status / location / model / notes); installing and removing go through assign / unassign.
create or replace function public.device_update(p_device_id uuid, p_model text, p_status text, p_location text, p_notes text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare d public.devices%rowtype; who text := public.actor_name();
begin
  if not public.can_manage_devices() then raise exception 'Not allowed to manage devices'; end if;
  select * into d from public.devices where id = p_device_id for update;
  if not found then raise exception 'Device not found'; end if;
  if d.status = 'installed' then
    update public.devices set model = nullif(btrim(p_model), ''), notes = nullif(btrim(p_notes), ''), updated_at = now() where id = d.id;
  else
    if p_status not in ('in_stock', 'defective', 'returned', 'lost', 'retired') then raise exception 'Invalid status %', p_status; end if;
    update public.devices set model = nullif(btrim(p_model), ''), status = p_status, location = nullif(btrim(p_location), ''),
      notes = nullif(btrim(p_notes), ''), updated_at = now() where id = d.id;
    if p_status <> d.status then
      insert into public.device_events (device_id, by_name, event, detail) values (d.id, who, 'status', replace(d.status, '_', ' ') || ' → ' || replace(p_status, '_', ' '));
    end if;
    if coalesce(nullif(btrim(p_location), ''), '') <> coalesce(d.location, '') then
      insert into public.device_events (device_id, by_name, event, detail) values (d.id, who, 'location', 'Location: ' || coalesce(nullif(btrim(p_location), ''), '(none)'));
    end if;
  end if;
  if coalesce(nullif(btrim(p_notes), ''), '') <> coalesce(d.notes, '') then
    insert into public.device_events (device_id, by_name, event, detail) values (d.id, who, 'note', coalesce(nullif(btrim(p_notes), ''), '(note cleared)'));
  end if;
end;
$$;

revoke all on function public.device_add(text, text, text, text, text), public.device_add_many(text, text[], text, text),
  public.device_assign(uuid, uuid, text), public.device_unassign(uuid, text, text, text), public.device_update(uuid, text, text, text, text)
  from public, anon;
grant execute on function public.device_add(text, text, text, text, text), public.device_add_many(text, text[], text, text),
  public.device_assign(uuid, uuid, text), public.device_unassign(uuid, text, text, text), public.device_update(uuid, text, text, text, text)
  to authenticated, service_role;
