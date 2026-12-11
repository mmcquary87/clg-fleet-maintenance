-- device_inventory_v: add whether the unit a device is on is still active (devices left on retired units are
-- hardware that can be pulled and reused). Column appended; everything else unchanged from 20261211020000.
create or replace view public.device_inventory_v as
select
  d.id, d.kind, d.serial_number, d.model, d.status, d.location, d.notes, d.source,
  d.assigned_unit_id, u.number as unit_number, u.type::text as unit_type,
  (select a.assigned_at from public.device_assignments a where a.device_id = d.id and a.removed_at is null limit 1) as installed_at,
  d.samsara_unit_id, su.number as samsara_unit_number, d.samsara_health, d.samsara_last_seen, d.samsara_synced_at,
  d.created_by, d.created_at, d.updated_at,
  u.is_active as unit_is_active
from public.devices d
left join public.units u on u.id = d.assigned_unit_id
left join public.units su on su.id = d.samsara_unit_id
where auth.role() = 'authenticated';
