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
Read-only. `/gateways`: `VG*` → ELD, `AG*` → asset gateway; other models (CM33 dash cams) are skipped. New serials are
added — installed on the matching unit (tractors by `samsara_vehicle_id`/VIN; trailers by VIN, else Samsara trailer name =
unit number) with an assignment opened (install date unknown), else in stock with a note. Serials already tracked only get
their Samsara columns refreshed (health, last seen, the unit Samsara reports); **CLG OS's status/unit/location are never
overridden** — a disagreement shows as "Samsara says unit N". First run (2026-12-11): 192 gateways → 42 ELDs + 104 asset
gateways imported and installed, 0 unmatched, 46 cameras skipped.

## Not built yet
- **Trailer interior sensors** can't be imported: the Samsara token lacks the Sensors permission (`/v1/sensors/list` → 401).
  Add read access to the token (or provide a CSV) and the import can cover them; until then add them in the app.
- Dash cameras (CM33) are skipped; the table could take a `camera` kind if wanted.
- Per-unit page shows current + previous devices; no "move all devices off a sold unit" shortcut yet.
