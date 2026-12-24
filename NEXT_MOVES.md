# Next moves, and gaps in OS (with design suggestions)

## Next moves (Dispatch → Next moves) — built
OS proposes the next action and drafts the message; a person reviews, sends and marks it. **OS never contacts a driver, customer or vendor.**
- Table `next_moves` (kind, audience, recipient, channel, subject/body draft, priority, status open → sent → done/dismissed, who/when). Changes go through `next_move_*` functions; direct writes are revoked.
- **Rule 1 (live): empty driver + repeat repairs.** Driver is empty (no load, not on home time) and the truck has N+ repair work orders in D days → "Send {driver} to a PM / service stop" with a text draft. N = 3, D = 7 are Dispatch rules (`nextmoves.repair_visits`, `nextmoves.repair_days`), **starting values, not confirmed** — edit in Dispatch → Rules.
- **Manual moves:** "Add a move" in the page (or Claude adds one on request). Seeded Dec 13 from Michael: Rincon empties request; Kamps/Kroger-over-limit update. Contacts are blank until entered.
- **Teams nudge:** `next-moves-run` (every 15 min) creates rule moves and posts new open ones to Teams once each. Needs the `TEAMS_WEBHOOK_URL` secret in Supabase → Edge Functions → Secrets (same one `dispatch-teams-alerts` uses). Without it nothing is posted.
- Roy (truck 5237, empty in Jacksonville, 7 repair work orders since Dec 8) is the first rule-generated move. "Xpress Lube" is not a vendor in OS yet (Love's is, as dozens of duplicate rows).

### Path to auto-communication (the goal)
1. **Now:** draft in OS, human sends, OS records who sent what.
2. **Contacts:** a customer/vendor contact book so drafts arrive addressed (gap 2 below).
3. **Send channel:** Microsoft Graph (Outlook) app, keys entered by Michael in Supabase only; send-as a shared mailbox. Messages log to `next_moves` (sent_at/by).
4. **Auto-send per kind, opt-in:** start with low-risk kinds (e.g. internal Teams reminders, empties requests to one named contact), keep a "hold for review" default, and an undo window. Driver texts and anything touching money stay human-sent until trusted.

## Gaps in OS (seen while building) and suggested design
1. **No trailer pool / empties tracking.** OS has no record of who holds our trailers (Rincon ~10), per-customer trailer limits (Kroger over by 1) or empties wanted. *Design:* a "Trailer pool" page: rows = location/customer, columns = holding, empty, limit, over/under; fed from Samsara trailer locations + a short manual count; each over/under raises a Next move.
2. **No customer/vendor contact book for operations.** Drafts can't be addressed. *Design:* contacts per customer/vendor (name, role, email, phone, preferred channel), reused by Next moves and the Brain; Recruiting contacts are a separate thing.
3. **Vendor list is messy.** Dozens of "Love's NNN" duplicates, no Xpress Lube. *Design:* vendor merge tool + a "service stops" list (name, city, services, hours) so a driver move can name a specific stop near the truck.
4. **No repeat-repair signal.** Truck 5237 had 7 repair work orders in 6 days with no flag anywhere. *Design:* "Unit health" strip on Units and the Board: repair visits in 7/30 days, open items, last PM date; also feeds Next moves.
5. **No outbound message log.** Nothing records what was sent to whom. *Design:* use `next_moves` as the log; show history on the driver/customer/unit pages.
6. **No customer ID in Alvys loads** (names only) — customer matching is by name (Brain, exclusions). *Design:* a customer master table with aliases once CapLog's customers are in Alvys.
7. **Brokerage has no carrier cost / margin** — margin shows Pending. *Design:* carrier-pay field per load (import or entry) before margin is computed.
8. **No agent run log** (Brain "Agent jobs today" is a placeholder). *Design:* each scheduled job writes a row (job, start, status, result count); Brain and an "Automations" page read it.
9. **Spare devices on hand** are not in Samsara (Devices shows 0 in stock until the shop counts). *Design:* "Receive a batch" entry or Samsara export import.
10. **Sidebar and page length.** Menu now folds; long pages (Brain) could use tabs. *Design:* compact summary row + tabs per panel if still too long.

## Per-user page access (Settings → Page access)
Role sets each person's default pages; an admin can switch any page on/off for one person (custom shows in the panel; Reset returns to the role default; admins can't change their own). Changes are logged in `page_access_log`.
Blocked in the database (not just hidden): Dispatch screens + Next moves (`dispatch_can_view()`), Coaching (`coaching_can_view()`), Insurance (`insurance_filings` restrictive policy). Other pages are hidden from the menu and page only, because they share tables (e.g. work orders feed Board, Spend and Work orders). Company Brain keeps its own switches. Tests: `supabase/tests/page_access_tests.sql`.

## Trailer audit agent (Dispatch → Trailer audit) — `clg-trailer-audit`
Watches Alvys and Samsara side by side. **Read-only** on both. Runs every 20 minutes (`trailer-audit-sync`: copies each recent Alvys trip's truck, trailer and stops — loading type, arrived/departed — into `trip_trailer_assignments`; the comparison with Samsara positions runs in the database, `trailer_audit()`).
- **Flag A — same trailer after a drop:** a truck's trip ended at a Drop / Drop&Hook stop and the truck left, but its next trip in Alvys lists the same trailer.
- **Flag B — Alvys vs Samsara:** an In Transit trip whose Alvys trailer is more than 2 miles from the truck in Samsara; a different trailer right next to the truck is shown as the likely real one.
- Each flag becomes an internal Next move (once). The agent is registered in `agents` and stamps its last run, so Company Brain shows it.
- **Coverage (Dec 13):** of 75 trips in transit, 62 are on trucks that are not CLG units (carrier / owner-op / brokered) — Samsara can't confirm those; all 13 on CLG trucks had fresh positions for truck and trailer. Of 344 trailers, 110 have a Samsara position (the rest have no gateway or no recent report).
- **First real result:** no flags in the last 8 days — every drop was followed by a different trailer in Alvys. Thresholds (2 mi, 0.3 mi, 45 min, 7 days) are Dispatch rules, starting values, not confirmed.
- Not covered yet: drop-and-hook *within* one trip, trailers with no gateway, owner-operator trucks. Tests: `supabase/tests/trailer_audit_tests.sql`.

### Loading-type watch (added Dec 13)
OS now watches the Live / Hook / Drop / Drop&Hook field on every stop (`trailer_loading_audit()`), on top of flag A:
- **C — trailer changed with no drop or hook:** previous trip ended Live, this trip starts Live, but the trailer is different (CLG trucks only).
- **D — hook with no change:** trip starts at a Hook / Drop&Hook stop but the trailer is the same as the previous trip's and nothing was dropped (CLG trucks only).
- **E — dropped but moved:** a Drop / Drop&Hook trailer that Samsara shows more than 2 miles from the drop stop within 12 hours (stop coordinates are stored from Dec 13 on).
- A running count of stops by loading type (last 7 days, Dec 13: Live 478, Drop&Hook 29, Drop 10, Hook 4, none blank).
- **First real result:** 46 trailer changes in 7 days; on CLG trucks 29, of which 17 had a drop/hook recorded and 12 did not (flag C). Carrier-truck rotations (17) are excluded. Moves are only created for trips still Dispatched / In Transit (4 today: trucks 3303, 3309, 3313, 6961).

## Weekly empty-mile audit for payroll (Drivers → Empty-mile audit) — `empty-mile-audit`
Built on the same Alvys-vs-Samsara comparison. **Read-only; changes no pay.** One line per CLG truck per week (payroll week Tuesday 00:00 – Monday 23:59, Eastern), rebuilt DAILY 7 AM ET as week-to-date through yesterday (Tuesday closes out the finished week) (or "Rebuild this week").
- **Alvys side:** trip loaded miles (prorated over the days the trip spans, so only miles inside the week count) and empty miles (counted in the week of pickup — what drivers are paid on). **Samsara side:** each truck's actual distance driven (fuel-energy report, same source as `samsara-miles`).
- **Flagging:** Alvys miles are routed, so every truck drives more than Alvys shows (Dec 7 run: Samsara 24% above Alvys fleet-wide). Lines are compared with the week's fleet norm (median Samsara/Alvys ratio); flagged when 75+ miles and 10%+ away from it, or a trip has no miles. Raw "driven empty" and "difference" columns are kept for payroll. Trucks with no Samsara data (owner-op trucks 585351, 522873) or Samsara far below Alvys show as "can't verify". Limits are Dispatch rules (`payroll_audit.*`), **starting values, not confirmed**.
- **Payroll workflow:** each line is marked Reviewed / Adjusted pay / No issue with a note, who and when; Download CSV for the payroll file. Page is limited to finance and admins by default (Settings → Page access can grant others; also enforced in the database).
- **First run (week of Nov 30):** 34 CLG trucks, 15 flagged, 2 can't verify; paid empty 7,480 mi, loaded 55,449, Samsara 79,103.
- Not covered: owner-operator and carrier trucks (not CLG units / no Samsara), pay rates (miles only, no dollars), and week boundaries for trips with no pickup/delivery time. Tests: `supabase/tests/empty_mile_audit_tests.sql`.

### No-ELD trucks (Penske subs) — audited by trailer (added Dec 13)
Trucks without an ELD have no Samsara miles, so the audit uses the **trailer they haul**: Samsara's GPS track for that trailer between pickup and delivery (clipped to the week) vs Alvys loaded miles for the leg. Empty / bobtail miles can't be seen from a trailer, so Alvys empty miles are shown but marked "can't verify". Ratio band 0.85–1.5 (Dispatch rules `payroll_audit.trailer_ratio_*`, starting values, not confirmed).
First run (week of Nov 30): truck 522873 (5 legs) trailer GPS 2,560 mi vs Alvys loaded 2,357 = 1.09; truck 585351 (4 legs) 1,780 vs 1,613 = 1.10. Both consistent. The page also shows **Alvys total miles** (loaded + empty): fleet total 62,929 = 55,449 loaded + 7,480 empty (Samsara 79,103 on ELD trucks).

### Empty-mile audit, revised: audit every empty LEG against the odometer (Dec 14)
The first version compared weekly totals with Samsara's fuel-energy report. Cross-checking on four trucks showed that report **overstates a week's miles by 6–32%** versus the truck's odometer and its raw GPS track (which agree within ~2%), so the weekly total now uses the **odometer**.
More important: **Alvys's empty miles are right for short moves but far too low on long repositioning legs.** The audit now measures every empty leg (a delivery to the truck's next pickup) on the odometer and sets it next to the empty miles Alvys has on the next trip. Examples, week of Nov 30: Jacksonville → Carol Stream 1,188 mi driven vs 52 in Alvys (truck 4813); Lexington → St. Marys 1,162 vs 41 (2071); McDonough → Summerville 1,016 vs 143 (5101); Jacksonville → Louisville 805 vs 16 (8619); New Orleans → Palatka 773 vs 60 (9435).
Week of Nov 30 totals: 137 empty legs on CLG trucks; **13,115 empty miles driven vs 6,259 in Alvys on the same legs** (+6,856). 14 legs flagged (75+ miles off): 13 driven more than paid (6,219 mi), 1 paid more than driven (77 mi). Loaded miles plus measured empty legs reconcile to the odometer within ~100 miles per truck, which supports the method. Odometer readings >6,000 mi in a week are rejected (truck 5718 showed 601,683: ECU reset); 8 ELD trucks had no usable odometer at the week edges ("can't verify" for the weekly total; their legs are still measured).
Not every driven mile is payable (home time, personal conveyance, shop runs): payroll decides. The page lists each leg. `empty-mile-diagnose` (read-only) explains a truck's week trip by trip with day-by-day Samsara miles, odometer, GPS track and legs. Run takes ~20 seconds.

### Daily odometer readings (Dec 14)
`unit_odometer_daily` stores one end-of-day odometer reading (miles) per CLG truck per Eastern date. The `odometer-daily` job records every truck's current odometer at ~11:55 PM ET (35 trucks report an odometer; 6 don't), and a one-time backfill filled the last 16 days from Samsara history using the last reading at or before 11:59 PM (Samsara logs an odometer only while a truck runs, so a parked truck's last reading is still correct). The empty-mile audit's weekly miles are now Sunday's reading minus the Sunday before, falling back to Samsara history only when a truck has none.
Week of Nov 30 after the change: 28 trucks with a weekly odometer (up from 25 usable), 62,285 odometer miles. On those trucks loaded 45,731 + measured empty legs 12,889 = 58,620, so about 94% of the odometer miles are accounted for; ~3,665 miles are not on any trip (yard moves, shop runs, home time). 4 ELD trucks still have no usable weekly odometer.

## System health (Settings → System health)

Every scheduled job that calls an edge function now goes through `sync_track(job, request_id)` (150 s timeout) and writes a row in
`sync_runs`; `sync_collect()` (every 5 min) reads pg_net's answer into it (HTTP status, the function's own `{error}`, or no answer).
`system_health()` (admins only) shows each job as ok / failing (last 3 runs failed) / stale (no success within
`sync_expectations.max_age`) / waiting. A failing or stale job opens one internal Next move (`dedupe_key = syshealth:<job>`, channel
teams), which posts to Teams once `TEAMS_WEBHOOK_URL` is set, and closes itself on recovery. Pure-SQL jobs are judged from
`cron.job_run_details`. Housekeeping: cron history kept 14 days, `sync_runs` 30 days. Original cron commands are kept in
`sync_expectations.original_command` for back-out.

## Retired one-off functions (Dec 14 2026 cleanup)

32 exploration/probe/test edge functions were replaced with a stub that answers HTTP 410 and does nothing. They held live
Alvys/Samsara credentials and returned raw data to anyone holding the public anon key (`claude-explore-missing-dvir` needed no
key at all). Delete them in the Supabase dashboard (Edge Functions → function → Delete):
alvys-explore-truck-documents, claude-explore-missing-dvir, claude-measure-light-speeding, samsara-explore-driver-safety,
samsara-explore-driver-safety-2, samsara-explore-driver-safety-3, sheet-explore-trips, sheet-explore,
hyper-alvys-explore-maintenance-dates, claude-probe-alvys-trailers, alvys-explore-drivers, samsara-explore-trailers,
alvys-explore-check-calls, alvys-explore-driver-events, claude-audit-alvys-maintenance, claude-probe-driver-app-logins,
claude-probe-dwight-speeding, alvys-explore-loads, claude-probe-trailer-100096, samsara-explore-odometer-miles,
claude-probe-alvys-scopes, claude-probe-samsara-trailer-miles, alvys-explore-kbx-transfer-type, samsara-explore-hos, alvys-test,
alvys-explore-trips, samsara-explore-ifta, claude-probe-samsara-devices, alvys-explore-active-trips,
alvys-explore-checkcalls-endpoint, backtest-driver-weekly-miles, FMCSA_WEB_KEY (a misnamed FMCSA probe, not a secret).
Their source folders were removed from the repo (git history keeps them). Kept on purpose: alvys-feasibility-review (used by the
app), empty-mile-diagnose and samsara-vehicle-assignment-audit (read-only diagnostics), and claude-probe-alvys-tenders /
alvys-sync-tenders (tender work in progress elsewhere). Backup tables audit_speeding_attribution_backup and
work_orders_backup_20260915 were dropped (20261214100000_drop_backup_tables.sql).

## PM alerts (Fleet → Units panel + Next moves)

`generate_pm_alerts()` runs hourly (cron `pm-alerts`, :17). Mileage PM countdown per active truck (next due = last_pm_odometer +
pm_interval_miles). One alert per stage per PM cycle: 5,000 / 2,500 / 1,000 mi left, PM due (0), then every 1,000 mi over
(rules `pm_alerts.*` in Dispatch → Rules, confirmed by the owner). Only the most urgent stage reached is alerted. Each alert is
logged in `pm_alerts`, opens/escalates one internal Next move per truck PM cycle (`dedupe_key pm:<unit>:<due>`; Teams once
`TEAMS_WEBHOOK_URL` is set; re-opens on escalation), and carries a driver message for whoever is signed into the truck in the
Samsara app. Recording the PM closes the item. **Drivers are not messaged**: `pm_alerts.driver_send_enabled` = 0 and no sender
exists yet. Alvys' public API has no messaging endpoint (its driver chat is Twilio SMS inside Alvys); Samsara's
`POST /v1/fleet/messages` can message the driver app but needs an API token with message-write permission.

## Vendor spend and invoices (Fleet → Vendors, Work → Work orders)

Vendors page: search (all screen sizes), date range (default YTD), and per-vendor spend from `vendor_spend_summary(start, end)`
(closed, non-voided work orders by date_closed; computed in the database). Click a vendor for its detail page: spend, invoice count,
average invoice, units serviced, open work, spend by month and category, and a searchable invoice list (CSV; click opens the work
order). A banner shows spend with **no vendor on file** (Dec 2026: 1,434 invoices / $849K YTD, about 66% of spend, mostly Alvys
maintenance records with no repair shop in Alvys); it opens the same detail view for those. Admins get a duplicate-vendor panel
(`vendor_duplicate_groups()` suggests, `vendor_merge(keep, merge[])` moves work orders and deletes the duplicates; nothing merges on
its own). Work orders has a Vendor filter (including "No vendor on file") applied in the query. The Alvys maintenance import now
matches vendor names ignoring case and extra spaces, and fills in a vendor on an imported work order that has none if Alvys later
names a repair shop (never replaces a set vendor).

## Unit maintenance notes (Fleet → Units)

`unit_notes`: one list per unit from two sources. Alvys truck/trailer **Notes** are copied hourly by `alvys-sync-unit-notes`
(cron `alvys-sync-unit-notes`, :33; read-only copy, edits/deletions in Alvys follow). Notes typed in CLG OS (`source 'os'`) stay
in OS; the author or an admin can mark them done. Some Alvys screens show notes the API doesn't return (3313's "needs kill
switch" is not in its API Notes list), so those are added in OS. Units also has a Next PM filter (overdue / within 1,000-10,000
mi / within 14-30 days / no PM data), a "next PM soonest" sort, and Export CSV of the rows on screen.

## Truck check out / Truck check in (Mechanic queue, and Units → a unit)

Debbie (Dec 24): two separate inspections. **Truck check out** = truck going out to a driver (stored as inspection_type
`assignment`); **Truck check in** = truck coming back (`return`). Each opens the same digital form locked to its type.
Filing either one also adds a line to the unit's driver check-in / check-out log (`unit_checkins`).

The paper "CLG Transportation Assigned Tractor Inspection" form is the digital form in `TractorInspectionForm` (also in the
Mechanic queue). It opens from the Mechanic queue or a unit's page, prefilled with the truck's driver, odometer, plate, kill-switch location,
Prepass and Love's RFID. Filing it:

- Raises a work order for each No / Needs attention item, skipping one already open on the truck from an earlier inspection.
- Runs `tractor_inspection_followups()`:
  - The truck keeps its kill-switch location, Prepass # and Love's RFID # (units columns).
  - One open maintenance note per standing problem: **needs kill switch**, **fire extinguisher missing / not secured**, and
    **binder documents missing**. The next inspection that finds the item fixed closes the note.
  - A **check in** is compared with the last filed **check out**. Anything that was OK when the driver
    took the truck and isn't now gets a note naming the driver: "check for a chargeback".
  - Cab / exterior / damage free text is copied onto the unit as a note.
- Filed inspections are listed on the unit's Compliance tab.

Nothing is sent to anyone; the notes and work orders are for the equipment team.
