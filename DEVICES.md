# Device inventory (Fleet → Devices)

Built 2026-12-11. Tracks ELDs (tractor gateways), trailer asset gateways and trailer interior sensors: serial, model,
status, where it is, which unit it is on, and every unit it has been on.

## Data
- `devices` — one row per physical device. `kind` = `eld` | `asset_gateway` | `trailer_sensor`; `status` = `in_stock` |
  `installed` | `defective` | `returned` | `lost` | `retired`. Installed ⇔ has a unit (check constraint). `location` is where
  it is when it isn't on a unit. A serial is unique however it is typed (dashes/case ignored). One ELD and one asset
  gateway per unit (several sensors per trailer are fine).
- `device_assignments` — unit history (installed / removed, by whom, note). `device_events` — audit trail of every add,
  install, move, removal, status/location/note change.
- Views `device_inventory_v` (with unit numbers) and `device_assignment_history_v`.
- **All writes go through functions** `device_add`, `device_add_many` (receive a batch), `device_assign` (install or
  move), `device_unassign`, `device_update` — they check the role (admin / dispatcher / mechanic / operations / safety),
  validate the unit type (ELD → tractor; gateway/sensor → trailer) and write the history. Everyone signed in can read.

## Samsara import (`samsara-sync-devices`, every 6 h + "Sync from Samsara")
Read-only. `/gateways`: `VG*` → ELD, `AG*` → asset gateway; other gateway models are skipped. Each asset gateway also lists
its **accessory devices** — the trailer interior (cargo) sensors, model `ACC-CRGO` — recorded as `trailer_sensor` devices on
the same trailer (dash cams `CM33` on tractors are skipped). New serials are
added — installed on the matching unit (tractors by `samsara_vehicle_id`/VIN; trailers by VIN, else Samsara trailer name =
unit number) with an assignment opened (install date unknown), else in stock with a note. Serials already tracked only get
their Samsara columns refreshed (health, last seen, the unit Samsara reports); **CLG OS's status/unit/location are never
overridden** — a disagreement shows as "Samsara says unit N". First runs (2026-12-11): 42 ELDs + 104 asset gateways + 99 trailer
sensors imported and installed, 0 unmatched, 46 cameras skipped. Samsara's health data also drives **Not reporting**
(not "Connected", or silent 48 h+; first look found 2 ELDs, both on inactive units) and **On inactive unit** (15 devices
still on retired units: 8 ELDs, 4 gateways, 3 sensors — hardware that can be pulled and reused).

## What Samsara can and can't tell us (explored 2026-12-11)
Can: gateways (serial, model, which asset it is on, connection health, last connected, 30-day data usage), their accessories
(cargo sensors, dash cams), the asset↔unit link (vehicle id / VIN / trailer name), trailers and tractors (VIN, plate, make,
year), live location. Can't: install dates / who installed / purchase or warranty, devices not registered to an org
(spares on a shelf), sensor readings or battery (needs the Sensors permission, `/v1/sensors/*` → 401), or the device registry
(`/devices` → 403 "not enabled for this client" — Samsara support can enable it).

## Not built yet
- Dash cameras (CM33) are skipped; the table could take a `camera` kind if wanted.
- Per-unit page shows current + previous devices; no "move all devices off a sold unit" shortcut yet.
