# Dispatch Planning module — build status

Source spec: the "CLG OS — Dispatch Planning Module Spec" doc (seven planning agents from the Oct 9, 2026
planning call, built as CLG OS screens, not Claude). Reference logic lives in the seven Claude skills
(`clg-driver-capacity`, `clg-market-pressure`, `clg-load-hygiene`, `clg-load-chain-builder`,
`clg-split-load-status`, `clg-gap-sourcing`, `clg-disruption-replan`).

Principles (from the spec): decision support only — every screen proposes, dispatch commits; yellow
(tentative) assignments only, never blue/dispatched; nothing contacts drivers or customers; one rules
library; CLG Transportation only.

## Built (2026-12-09)

| Piece | Where |
|---|---|
| Rules library + editor | `dispatch_rules` table (seeded from `clg-rules.md`), Dispatch → Rules (admins edit; RLS enforces) |
| Original LBT | `alvys_loads.original_lbt`, saved once by trigger the first time `scheduled_pickup_at` moves (LBT assumed = scheduled pickup / ship time) |
| Access | `dispatch_can_view()`: dispatcher / operations / admin / planning_agent / service role |
| Drivers tab | `dispatch_driver_capacity_v` → Dispatch → Drivers (tier, empty point/time, hrs at empty, usable miles, radius, flags) |
| Pressure tab | `dispatch_market_pressure_v` + `dispatch_markets` → Dispatch → Pressure (watch-list markets; other markets behind a toggle) |
| Board cleanup tab | `dispatch_board_hygiene_v` → Dispatch → Board cleanup (scorecard risk, :01 times, 23:59 appointments, stacked loads) |
| Chains tab (**record-only**) | `dispatch-build-chains` edge function → `chain_runs` / `chain_proposals` / `chain_proposal_legs` → Dispatch → Chains. One card per driver: next 2–4 loads (lane, times, deadhead, loaded miles, revenue, hours left, why), totals, $/mi, where the chain ends and the gap lane. **Accept / Reject only record the decision in CLG OS** — nothing is written to Alvys; "Copy for Alvys" gives the text to key in by hand. Rebuilding supersedes anything still waiting; accepted chains are kept and their loads/drivers stay out of the next run. Dispatched loads are only offered to another driver when it saves ≥ `replan_min_savings_miles` of deadhead, labeled "already dispatched — call the driver". |
| Teams alerts | `dispatch-teams-alerts` edge function + hourly cron; **sends nothing until the `TEAMS_WEBHOOK_URL` secret is set** |

**CLG freight only:** `excluded_customers` lists customers whose freight belongs to Capital Logistics Group (CapLog) — CLG has no liability to move it — and `is_excluded_customer()` hides them from the dispatch load view (so Pressure, Board cleanup and Chains) and the planning-agent load views. Seeded with *Indiana Sugars*; admins add more in the table. Not applied to the driver view (a CLG driver hauling one is still real capacity) or the trip-based Operations KPIs. **Exception — connecting loads:** on the Chains screen, "Include CapLog connecting loads" (off by default) lets a chain use CapLog freight (`dispatch_load_facts_all_v`, flagged `is_caplog`) as a connector: only after a CLG leg, at most one per chain, never scored as a gap fill, and tagged "CapLog connector". Open question: whether loads billed to *Capital Logistics Group* itself (172 historical, 2 active) should also be hidden — left visible for now, since CLG may carry those as the carrier.

**Fleets (flatbed):** drivers in the `flatbed` fleet (Darrell Rushton, the only one) only run flatbed freight, defined as loads picking up at Hosford, FL (KBX Logistics; Rules `fleet.flatbed_names` / `fleet.flatbed_pickups`). The Chains builder never plans a van driver onto Hosford freight or a flatbed driver onto van freight; Pressure ignores flatbed freight as demand and flatbed drivers as supply; the Drivers tab shows the fleet and a "Flatbed only" tag. Other fleets (local, regional, long haul, super regional) aren't treated differently yet.

**Which loads a driver can be planned onto:** Open (a new assignment), Covered (yellow — driver not told, free to swap) and Dispatched-but-not-picked-up (blue — driver already told, re-plan needs a call). Anything picked up (In Transit, Delivered, Invoiced, Completed, Paid) is never offered. Pressure's *need* counts Open loads only (per the market-pressure method); *Could re-plan* shows the covered/dispatched loads alongside.

All views are read-only except Chains, which saves your Accept/Reject decision (and nothing else). Samsara hours (`unit_hos_status`) and the 15-minute Alvys trip refresh already existed;
the open-loads sync runs every 30 minutes (staggered).

## Assumptions made (editable in Rules, flagged "Proposed")

Tier cut-offs (Flex ≥ 40 / Tight < 15 hrs), stretch flag, 150-mi max deadhead, 100-mi supply radius, chain
weights, rate band, road-miles factor (straight-line × 1.2), "stale load" cut-off (14 days past pickup).
Markets = pickup **city** for demand, **radius** for supply. Recap hours are not tracked (counted as 0); no
approved home-time data feeds in yet (`planned_home_time` is empty), so no driver is marked "Home time".

## Not built yet

- Chains: write-back of an accepted chain to Alvys as yellow assignments (needs the narrow write key + a Rules switch); editing a chain (today: reject and rebuild); the skill's "next-best option" conflict rule; loaded-trailer bonus, Palatka/Owasso first-in-first-out and DHL early-load scoring (no data feed yet). Revenue shows "rate n/a" where Alvys has no customer rate on the load.
- Phase 3: Trailers & splits (needs the DHL trailer-report email rule).
- Phase 4: Sourcing (Claude drafts partner emails), Replan.
- Write-back to Alvys (yellow assignments, Important flag, original-LBT field) — needs confirmed Alvys write access.
- Board cleanup: proposed open→covered time changes, split check-call gaps, facility watch-outs (Mendez, St. Mary's, DHL early-load).
- Pressure: Louisville yard trailer count.
- Back-filling `original_lbt` for existing loads from the hourly Alvys backup sheet (history since 2026-08-26).

## Chains: same-day utilization (Dec 17 2026)

The chain builder (`dispatch-build-chains`) no longer lets a driver sit 1-2 days for a reload while they still have hours that
day. Using each truck's Samsara clock (`unit_hos_status` drive/shift remaining, less the drive to get empty):
- The next pickup must start within `planning.max_idle_hours` (6) of the driver being empty. If nothing fits, the chain stops
  and the gap note says "source a load", with the drive/shift hours left and the nearest open reload that was skipped.
- A driver with under `planning.min_drive_hours_for_reload` (3) drive or shift hours left that day is treated as done; a
  next-day pickup is fine up to the 10-hour reset (`planning.reset_hours`) plus the max idle.
- If the driver already has a planned load in Alvys that is too far out, the builder looks for a FILL load that picks up near
  the empty point and still gets the driver back to that planned pickup in time; none found -> "Idle ~Xh ... source a load".
- Every hour of waiting costs `chain_weight_idle_per_hour` (-2) in the score.
The 6 h / 3 h / -2 values are starting values, not confirmed -- editable in Dispatch -> Rules.
- Market-aware cutoff: if the empty point is a strong shipping market -- within `planning.strong_market_radius_miles` (75) of
  a watched market short on trucks that day, or with at least `planning.strong_market_min_loads` (3) open unassigned loads
  picking up within that radius in the next 24 h -- the "done for the day" cutoff drops from 3 h to
  `planning.min_drive_hours_strong_market` (1 h), so freight is still sourced. The gap note names why the market counts as
  strong. Starting values, not confirmed.
- Early-ship asks: when a driver with hours would sit for a later pickup (their own next planned load, or the nearest
  unassigned reload), each run drafts a Next moves task (customer update, email) asking that load's customer whether it
  can ship earlier, from when the driver could be there. Drafts only -- nothing is sent. One open task per load
  (`early:<load>`); if several drivers point at the same load, the one who can be there first is named. A ready time
  between 8 PM and 6 AM ET is moved to 6 AM; gaps under 2 h, CapLog loads and Crossville appointments are skipped. A later
  run refreshes an open ask, never reopens one a person sent or dismissed, and closes asks it no longer needs.
