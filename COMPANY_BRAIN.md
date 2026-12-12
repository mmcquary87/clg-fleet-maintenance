# Company Brain (leadership page) — build status

Spec: `docs/COMPANY_BRAIN_SPEC.md`. Page: **Company Brain** nav group → `web/src/components/brain/BrainView.jsx`.
Read-only: nothing here sends, quotes or changes a record. API keys stay server-side.

## What's built (phase 1)
- **Access (v1 = Michael only).** `brain_access` rows (`owner`, `page`, `brief`, plus per-panel keys). All reads go through
  `brain_*` database functions that check access; writes are owner-only audited functions (`brain_audit_log`). Direct table writes are revoked.
- **Live panels:** Dispatch & Fleet (CLG Transportation; from the Dispatch views) and Brokerage (Capital Logistics Group; from `alvys_loads` for customers on `excluded_customers`).
  Customers / Finance / Safety & People / Maintenance show "Coming soon" with their data source; no numbers.
- **Morning brief** (`brain-morning-brief` edge function, cron `brain-morning-brief`, weekdays 6:30 AM ET): Closed / Stuck / Needs your call, top 5 each by dollars,
  summarized by Claude (plain facts if that fails). Owner can press **Refresh brief**.
- **Settings → Company Brain** (owner only): users + panel toggles, customers (On dashboard / Top / order), names left out of every figure, Refresh customer list.
- Tests: `supabase/tests/brain_tests.sql` (run in the SQL Editor; ends with "BRAIN TESTS PASSED (n checks)", saves nothing).

## Decisions / assumptions
- Customers are keyed by **lower-cased name** (Alvys loads carry no customer id). CapLog freight = `excluded_customers` list (will grow as CapLog moves customers into Alvys).
- **Silver Moon** is Darrell Woodard's DBA (he is paid through his LLC). He is a driver we track, so he is deliberately INCLUDED in Brain figures (spec line "Silver Moon excluded" not applied). Only a customer-name match on "Silver Moon" is on the exclusion list.
- Test customers (name contains the word "test") are always excluded. Loads dated after today are excluded. An Open CapLog load older than 3 days is treated as stale, not "uncovered".
- **Margin % = Pending** (no brokerage transactions / carrier cost yet). **Loads not tracking** = CapLog loads In Transit with no check call on record (no threshold invented).
- No colour judgements (no approved thresholds); lead-time numbers hidden; missing data shows a labelled placeholder.
- Agents seeded from spec §7 (8 rows, `not_live`); Foundry agents aren't named in the spec so aren't seeded; `agents/*.md` files are not created. "Agent jobs today" has no run log yet → placeholder.
- Customer reorder uses up/down buttons (works on phones), not drag.
- `dispatch_can_view()` also admits users with the Brain `dispatch_fleet` panel.

## Not built yet
Customers, Finance, Safety & People, Maintenance panels; department map (phase 3); agent run log; sharing the Brain with anyone besides the owner.
