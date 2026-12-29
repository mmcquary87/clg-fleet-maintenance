# Repair shop database & breakdown shop recommendations

Status of the build from the spec "Repair Shop Database & Breakdown Vendor Recommendation — CLG OS Build Spec"
(2026-12-24). CLG Transportation data only. Shops are rows in `vendors`; nothing here contacts or dispatches a shop.

## What's built

**Shop data (vendors).** New columns: street, city, state, zip, lat/lng, geocode_quality (street | city | failed),
location_source (receipt | manual | gps_inferred), phone_normalized (E.164), website, is_mobile_service, is_24_7, status
(active | pending_review | do_not_use + reason), field_sources (who set each field), first_seen_at, last_used_at. The old
address / phone / specialty_category stay as they were.

- A person's edit marks the field `manual` (trigger `vendors_track_manual_edits`); a receipt never overwrites it.
- Only admin and the new **maintenance** role can approve a shop or mark it do-not-use (`vendors_status_guard`), and a
  do-not-use needs a reason.

**Receipts → shops.** `scan-invoice` now also returns `vendorDetails` (name, street, city, state, zip, phone, email,
website, isMobileService). Each field is null unless it's printed on the document. `email-intake` passes it to
`vendor_match_or_create()`, which matches in this order:

1. receipt alias (normalized name + city);
2. the same phone;
3. name ≥ 60% alike (pg_trgm) in the same city, or a shop with no city yet;
4. otherwise a **new shop pending review**.

It also follows these rules:

- Every raw vendor string is kept in `vendor_aliases`.
- Only empty or receipt-set fields are filled. A value written differently ("Ave" / "Ave.") is not a change.
- The mobile flag can be set on by a receipt but never switched back off.
- A different city on a chain's receipt (Love's, TA) makes it a separate shop, never moving the address.

**Geocoding** (`vendor-geocode`, every 15 min):

- Street addresses go to the US Census geocoder (free, no key).
- City-only addresses go to OpenStreetMap Nominatim (1 request per second, city name only). These are labelled
  "approx." everywhere.
- Swapping to Google or Mapbox later only means replacing two functions and adding a secret.

**Backfill** (`vendor-backfill`, idempotent, resumable, `vendor_backfill_progress`, logged to `sync_runs`):

- Re-reads the stored work order documents and inbound receipts (dismissed ones included).
- Links each document to its work order's shop when the names agree. It never changes a work order's vendor.
- Stops reading a shop's documents once the shop has its address (cost saver).
- `mode: "gps"`: for shops still without a location, it uses where the truck sat 2 h+ during a closed repair (Samsara
  history). Stored as `gps_inferred` and shown as approximate.
- `mode: "dupes"`: runs duplicate detection.
- `vendor_backfill_report()` gives the counts.

**Capabilities** (`vendor_capabilities` view over a materialized view, non-voided and non-estimate work orders):

- Per shop × category: jobs, last job, median cost, average turnaround, "back within N days" repeat rate, warranty
  recovered.
- Fleet benchmarks per category: median cost, 90th-percentile turnaround.
- Refreshed nightly and within 5 minutes of a work order change.
- Readable by fleet roles only: no drivers, recruiters or planning agent.

**Review (Vendors page, admin + maintenance):**

- New shops: approve, edit, or do-not-use with a reason.
- Possible duplicates: keep first / keep second / not the same. `vendor_merge` now also moves aliases and fills
  blanks, and is open to the maintenance role. This replaces the old admin-only name-group duplicate panel.

**Vendor page:** a shop card with the address (map link), tap-to-call phone, badges, capabilities table and receipt
aliases. The vendor form has street / city / state / ZIP, website, and the mobile and 24/7 flags.

**Find a shop page** (Fleet → Find a shop, page key `findShop`, on by default for admin / maintenance / mechanic /
dispatcher / operations / safety): asks the breakdown questions in order:

1. **Where is the breakdown?** Address, town, highway exit or truck stop, or a pasted map pin. Leave it blank to use the
   truck's GPS.
2. **Unit number.**
3. **What's the problem?** A plain-language list, plus whether the truck can move.

Typed locations go through `geocode-place`: a pasted pin is used as typed, and a street address goes to the US Census
geocoder. Towns, exits and truck stops go to OpenStreetMap from the dispatcher's browser, because the free OpenStreetMap
services return 403 to Supabase's servers. Mile markers usually can't be found, so use the nearest exit or town, or a pin.

**Find a shop** (Unit page and open work orders):

- `breakdown_recommend()` ranks active shops with coordinates within 50 mi, widening to 100 mi when there are fewer
  than 3.
- A shop qualifies if it has done this category, or General Repair for a mechanical problem, or towing / mobile
  service when the truck can't move.
- Scoring follows the spec weights, plus the mobile bonus. Shops with little history get a "Limited history" badge.
- The truck's Samsara position is flagged when older than 30 min, and a location can be typed in instead.
- Every run is saved to `breakdown_recommendations`.
- `breakdown_choose()` records the pick. It puts the shop on the work order if that order has none, or opens an
  Open work order (Urgent / Unit down).
- The panel ends with a plain link to TruckDown for a manual search.

**Settings** (`vendor_reco_settings`, Vendors page → Breakdown shop recommendation settings, admin): radius, expanded
radius, results shown, weights, mobile bonus, limited-history jobs, recency window, repeat window, online lookup (off),
approver role, stale-location minutes. Every value is still **Default** (spec PENDING) until someone confirms it.

**Category map** (`issue_category_map`, editable): DVIR defect / fault code text → category (spec §7). The function
`issue_category_for()` is ready; the DVIR and fault entry points for Find a shop aren't wired yet.

## Flags / conflicts (spec rule 8)

- **No Maintenance or Safety roles existed.** A `maintenance` role was added (invites + Settings).
  - Safety already existed. It can run recommendations and read the stats.
  - Mechanic can run recommendations but cannot approve shops.
- **The geocoding provider was PENDING.** The owner asked about TruckDown, which has no public API or data feed, so
  nothing is pulled from it. The panel links to it instead.
- **Online lookup** stays off. It needs a maps or Places account.
- **Existing `vendors` RLS** still lets any signed-in user read and write vendors, a driver login included. The new
  tables and cost statistics are role-gated; `vendors` and `work_orders` (which carry cost) were left as they were and
  should be tightened separately.
- **The repeat-repair rate** is noisy for routine categories: washes repeat weekly and tires come back for other wheel
  positions. It's only 10% of the score.
- **Some invoices print a corporate remit-to address** (e.g. a tire maker's HQ). Use the review queue or the vendor
  form to correct them; an edit is never overwritten.

## Backfill result (Dec 24)

- **Documents:** 52 receipts and 272 work order documents read; 557 skipped (the shop already had its address, voided,
  or no shop name).
- **Shops:** 153 of 218 now have a street address (was 1), 152 have a phone, and 131 are on the map. 15 new shops were
  found and are pending review.
- **Duplicates:** 76 possible pairs are in the review queue.
- **GPS fallback:** it placed 10 shops, but spot checks showed several wrong. One was a shop named "Milan, Mi", and two
  were generic "loves" records both put at the same Jacksonville stop. All 10 were moved to **pending review**, with a
  note on each to check the location first.
- **Samsara errors:** 10 shops got a Samsara 400 error on the GPS history request. They have no location yet.
- **City-only shops:** 3 shops have only a city. The server-side city geocoder is blocked (see above), so they aren't on
  the map until someone adds the street.

## Open decisions (owner: Michael)

Radius / expanded radius, online lookup and provider, ranking weights, mobile-service bonus. All are editable on the
Vendors page, and each shows "Default" until confirmed.
