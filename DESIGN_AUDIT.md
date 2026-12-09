# CLG OS — UI audit (2026-12-09)

Scope: the React frontend (`web/src`), 113 component files / ~23,800 lines, 22 main screens checked at desktop
(1440 px) and phone (390 px) width. Method: code measurements (grep counts) plus Playwright renders with
**empty mock data** — so layout, empty states and overflow are measured; real-data density (long tables,
long names) is not, and is likely worse. Verdict: **build on the existing design system, don't restart it.**

## What's already good

- Tokens are the real foundation and are respected: ~2,740 `var(--clg-*)` uses vs. 32 hard-coded hex colors.
  150 of those 182 hex-ish hits are `#fff`. The palette, type families and shadows are consistent app-wide.
- The `ds/` components are widely adopted: Button (70 files), Alert (60), Input (50), Select (43), Card (35),
  Badge (33), StatusPill (24), Field (24).
- Desktop is clean on every screen checked: no horizontal overflow, consistent shell (sidebar, breadcrumb,
  eyebrow + title + lede page header), restrained color.

## Findings, in priority order

### 1. Phone layout is the biggest gap (12 of 22 screens overflow sideways)
Screens whose page is wider than a 390 px phone (overflow in px): Inspections 558, Accountability 607,
Onboarding 441, Leads 382, Safety Scorecard 357, Recommendations 324, Mechanic 302, Insurance 218,
Operations 171, Home time 111, Spend 25. Only 13 of 113 components use `useIsMobile` and there are 2
`@media` rules in the whole app, so phone behavior is ad hoc per screen.
Shell problems on phone, visible on every screen:
- The sidebar becomes a 64 px icon rail with ~20 unlabeled icons — you must guess what each is, and it
  takes 16% of the width.
- The "+ New work order" button crowds/overlaps the breadcrumb in the top bar.
- KPI cards are cut off at the right edge (Inspections: the third card is clipped).
- Date-range chips (Today / This week / … / Custom) wrap into 3 ragged rows.
Screens that already work on phone: Board, Tracking, Reloads, Work orders, Receipt inbox, Units, Vendors,
Drivers roster, Dispatch Drivers, Dispatch Chains, Recruiting home.

### 2. Tap targets are small
Every screen has 3–37 interactive elements under 32 px (Work orders: 37, Safety Scorecard: 17, Operations:
16, Inspections: 16). Icon-only buttons and filter chips are the usual cause. Phone guidance is ≥ 44 px.

### 3. The same small components are rebuilt per screen
`Chip` is defined 5 times (Planning, Dvir, IncidentMap, DriverSafety, Insurance), `SectionCard` 4 times,
`Stat`/`StatBlock`/`KpiTile` 5 times, `Field` 3 times, plus local `Section`, `Pill`. They look *nearly* alike
but not identically, so chips and stat tiles differ subtly screen to screen. The ds `Table` is used in only
11 files while 27 hand-written `<table>`s exist; 191 raw `<button>`s and 39 raw `<input>`s bypass `ds`.

### 4. Type scale has no scale
~20 distinct inline font sizes, including fractions: 12.5 (240 uses), 13 (230), 11.5 (154), 12 (152), 11 (127),
10.5 (71), 10 (35), 9.5 (19). Text this small (9.5–11.5 px) is common in tables and labels and is hard to read
on a phone or in a truck. Border radius is mostly tokenized (only 21 literals) — that part is fine.

### 5. Page structure varies
Some screens use the eyebrow + title + lede header (Dispatch, Work orders); others lead with a dark KPI band
(Board, Company/Spend, Operations) or tabs. Not wrong, but a planner moving between screens has to re-learn
where filters, the primary action and the date range live. Date-range chips repeat on many screens
(Work orders, Inspections, Safety, Spend) with local copies.

### 6. Navigation is long
The sidebar has 7 groups and ~27 items; a few labels repeat ("Drivers" appears under Drivers and under
Dispatch; "Home time" under Drivers and for drivers' own view). Role-filtering already trims it per user,
but an admin sees everything. Consider shorter labels and collapsing rarely used groups by default.

### 7. Empty/loading states are inconsistent
Some screens show a card with "Nothing waiting…", others show a bare table header, others a spinner with
different wording. Worth one shared EmptyState / Loading component.

## Progress

- 2026-12-09: **Phone shell done** (step 1). On phones the icon rail is replaced by a hamburger in the top bar that opens a labeled slide-over menu (44 px rows, scrim, Escape closes, page doesn't scroll behind it); the top bar shows just the page title and "New work order" becomes a 44 px icon button. Desktop unchanged. Pages now get the full phone width, which alone removes ~64 px of the horizontal overflow; the wide tables/toolbars on the 11 other screens are still to fix (step 4).
- 2026-12-09: **Shared pieces, batch 1** (step 2). New in `ds/`: `FilterChip` (replaces 5 identical local `Chip` copies; 26 px on desktop as before, 40 px on phones), `SectionCard` (titled card with item count; replaces 2 identical copies in the inspection forms), `EmptyState` (Dispatch screens + Reloads). Still to do: stat/KPI tiles (5 variants — they differ, need a decision), `PageHeader`, tables, the remaining ~190 raw `<button>`s, and the Insurance `Chip` (a different thing: a mono tag).
- 2026-12-09: **Phone overflow, first five screens** (step 4): Inspections, Accountability, Onboarding, Leads and Safety Scorecard now have zero sideways overflow at 390 px (empty-data render). Causes and fixes: the shared `Table` now always sits in a scroll container and has an opt-in `mobile="cards"` mode (stacked cards; sort becomes a "Sort by" select; column filters stack; `primary: true` marks the card title) used on the tables of these screens plus Planning Recommendations; KPI tile rows use `repeat(auto-fit, minmax(150px, 1fr))` (same look on wide screens); fixed-width filter bars and 2-up panels get the `clg-stack-phone` class (one column on phones); filter rows wrap; Safety's six-tab strip scrolls sideways. 
- 2026-12-09: **Phone overflow, remaining five** (step 4): Mechanic, Insurance, Operations, Home time and Spend. Spend was already fixed by the phone menu; the others were non-wrapping button/tab rows (Mechanic, Insurance, Home time) and a grid column that couldn't shrink (Operations: `minmax(0, …)`). Re-ran the full audit: all 22 screens × desktop and phone have zero sideways overflow and no page errors (empty-data render — real data with long names/rows still needs a look).
- 2026-12-09: **Phone tap targets** (step 5): measured 187 undersized interactive elements (<40 px) across the 22 screens at 390 px — raw chip-style buttons 26 px, ds `Button` 29–34 px, selects/inputs 31–34 px, drawer icon buttons 22 px. Fix is phone-only, at the shared level (`ds/tokens.css`): buttons, selects, textareas and text inputs are ≥ 40 px tall (buttons also ≥ 40 wide), `Button` size md/lg is 44 px, drawer icon buttons are bigger; `.clg-tap-compact` opts a control out. Re-measured: 0 undersized targets, still 0 overflow, 0 errors. Not covered: checkboxes/radios and the `Toggle` switch (left at native size), and spacing between adjacent targets.
- 2026-12-09: **Phone type floor** (step 3, interim): on phones 33% of text (258 of 785 pieces) was under 12 px (9.5–11.5 px, worst on Operations 114, Insurance 35, Accountability 28). `ds/tokens.css` now sets a phone-only floor of `--clg-size-caption` (12 px) by matching those inline sizes; re-measured 0 pieces under 12 px, no overflow, no errors; desktop sizes untouched. This is deliberate tech debt: the proper fix is a shared scale (caption 12 / small 13 / body 14 …) that components use instead of ~20 hand-picked inline sizes, after which the block can be deleted.
- 2026-12-09: **Shared page header** (step 2, batch 2): new `ds/Page` (centered container; 28 px padding on desktop, 16 px on phones — most pages previously kept 28 px on a 390 px screen) and `ds/PageHeader` (eyebrow, 24 px title, optional icon, lede, actions on the right that drop below the title on phones). Migrated 13 views: Reloads, Units, Vendors, Roster, Home time, Insurance, Onboarding, Leads, Accounts, Contacts, Campaigns, Tasks, Operations; ledes now share one size/spacing. Full audit re-run: 0 overflow, 0 errors, 0 undersized targets. Not migrated (different structure): Work orders, Receipt inbox, Planning, Safety, Accountability, Inspections, Spend/Company, Board, Tracking — next candidates.

## Recommended order of work

1. **Phone shell** (one change, helps every screen): replace the icon-only rail with a hamburger + slide-over
   labeled menu on phones; give the top bar a compact layout (primary action becomes an icon button).
2. **Shared primitives** into `ds/`: `Chip`/`FilterChips`, `DateRangeChips`, `SectionCard`, `KpiTile`
   (one `StatBlock`), `EmptyState`, `PageHeader`; migrate the duplicates. Pure refactor, no visual redesign.
3. **Type scale tokens** (e.g. 11 / 12 / 13 / 14 / 16 / 20 / 24+) with a 12 px minimum for body-level text;
   sweep the fractional sizes.
4. **Responsive tables**: one `ResponsiveTable` that turns rows into stacked cards under ~640 px; fixes
   most of the 12 overflow screens (they are mostly wide tables and non-wrapping toolbars).
5. **Tap targets**: 44 px minimum on phone for buttons/chips/icon buttons.
6. Then mockups for the 3–4 highest-use screens (Board, Drivers, Dispatch, Work orders) before touching them.

## Not covered by this audit
Real-data density (long tables, long names, many rows); keyboard/screen-reader accessibility and color
contrast measurements; the driver-facing and mechanic screens as those roles (checked only as admin);
print/PDF views.
