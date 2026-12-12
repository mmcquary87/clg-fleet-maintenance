# CLG OS — Company Brain Module Spec

Status: v1 build spec · 2026-12-12 · Owner: Michael McQuary
Mockup: CLG OS Company Brain mockup (Claude Design canvas: desktop, phone, settings)

## 1. Purpose and scope

Company Brain is a leadership page inside CLG OS that shows both companies on one screen: a morning brief, one panel per department with three key numbers, and the agents that work each department.

- Route: `/brain` in CLG OS (Next.js on Vercel, Supabase backend). Desktop and phone.
- Entities: **CLG Transportation** (MC 873396, asset carrier) and **Capital Logistics Group** (MC 881808, brokerage). Never combined without a label. Entity filter: All / CLG Transportation / Capital Logistics Group.
- Framing: decision-support, not governed KPIs. Ships without Finance sign-off.
- v1 is read-only. Agents draft; people approve. No sends, quotes or record changes from this page.
- Out of scope: personal panels (later, separate Michael-only view).

## 2. Access control

v1 is Michael only. The access model is built now so users can be added later without a rebuild.

- Settings → Company Brain → Users: add user, page on/off, per-panel and per-brief view toggles. Only the owner sees this screen.
- Table `brain_access` (see §9). Row-level security on every Company Brain table, view and function. Enforced server-side, not just in the UI.
- Every access change is written to `brain_audit_log`.

## 3. Page layout (matches mockup)

1. Top bar: star mark, "Company Brain", entity filter, last-updated time.
2. Header tiles: Departments · Agents active · Agent jobs today · Needs your call (scarlet).
3. Morning brief (2/3 width): three columns — Closed / Stuck / Needs your call.
4. Department map (1/3 width, desktop only): 3×3 grid, CLG hub in the center, a status dot per department. Tap jumps to the panel.
5. Department panels: 3-column grid desktop, stacked on phone. Each: number badge + name + entity label; three stat tiles; one live work item; agent chips with status dot.

Phone: no map; brief first, then compact panel cards (name, three numbers, one-line live item).

Styling: Capital Logistics Group design system. Dark field = `--clg-gradient-brand`; tiles = royal-blue gradient; scarlet only for "needs your call" and critical values; radii 0–4px; Montserrat headings, Poppins body. No emoji.

## 4. Department panels

| # | Panel | Entity | Three numbers | Live work item | Agents | Data | v1 build |
|---|---|---|---|---|---|---|---|
| 01 | Dispatch & Fleet | CLG Transportation | Trucks short today · Drivers with hours · Load-board issues | Market balance by market | clg-market-pressure, clg-driver-capacity, clg-load-hygiene, clg-load-chain-builder, clg-disruption-replan | Alvys, Samsara | **Live** |
| 02 | Brokerage | Capital Logistics Group | Loads covered today · Margin % last 7 days · Loads not tracking | Uncovered loads list | clg-gap-sourcing, CLG Tracking Agent | Aljex until Alvys move, then Alvys | **Live** |
| 03 | Customers | Both, labeled | Open tenders · On-time % 7 days · Accounts waiting on a reply | Top customer cards, then other selected customers | (placeholder) | Alvys, Outlook | Placeholder |
| 04 | Finance | Both, labeled | Invoices sent this week · AR over 30 days ($) · Delivered not billed | Triumph go-live tracker | (placeholder) | Sage CSV; Triumph after go-live | Placeholder |
| 05 | Safety & People | CLG Transportation | Open driver infractions · Applicants in pipeline · Open roles | Driver screening queue | Driver scoring, DS-01 | CLG OS, Tenstreet | Placeholder |
| 06 | Maintenance & Compliance | CLG Transportation | Inspections due < 14 days · Open repairs · Spend anomalies | Annual inspection list | Compliance page logic | Alvys, CLG OS | Placeholder |

Any threshold or color band without governance sign-off shows **Pending** in neutral color.

## 5. Customer selection

- Settings → Company Brain → Customers lists every customer from Alvys (plus Aljex until the brokerage move).
- Each row: **On dashboard** switch, **Top customer** switch, drag-to-reorder.
- Top customers: full cards first (loads last 7 days, on-time %, revenue 30 days, open issue). Other switched-on customers: compact list below.
- Switched off = excluded from the Customers panel and the morning brief; still counted in company-wide totals elsewhere.
- Default seed: top 10 by revenue over the last 90 days = Top + On; all others Off.
- A customer of both entities shows one card per entity, labeled.

## 6. Morning brief

- Built 6:30 ET weekdays by a scheduled Supabase edge function; visible by 7:00. In-app only for v1.
- Lists: **Closed** (since last brief), **Stuck** (no movement: no reply 5+ days, no check call, overdue), **Needs your call** (approvals, accept/counter/pass, exceptions).
- Max 5 items per list, ranked by dollars or customer impact. Each item tagged with entity and linked to its source record.
- Summarized with the Claude API from structured inputs; raw data stays in CLG OS.
- A user sees only items from panels they can view. Switched-off customers excluded.
- v1 sources: Alvys loads/trips, Samsara, brokerage loads. Outlook/Teams added later.

## 7. Agent registry

- Each agent is a plain file: `agents/<department>/<agent-key>.md` with sections *When*, *Steps*, *Never*.
- Table `agents` (see §9). Panel chips show green / amber / gray for last run OK / failed / not yet live; tap opens the file and recent runs.
- Seed: clg-market-pressure, clg-driver-capacity, clg-load-hygiene, clg-load-chain-builder, clg-gap-sourcing, clg-disruption-replan, clg-split-load-status, dispatch-opportunity (in build), Foundry agents (`runs_in = 'alvys_foundry'`).

## 8. Data sources

| Source | Feeds | How | Status |
|---|---|---|---|
| Alvys | Loads, drivers, trips, inspections | Google Sheets one-way sync; Alvys MCP (read-only) | Live |
| Samsara | HOS, location | API read-only | Live |
| CLG OS tables | Safety scoring, screening, compliance | Direct | Live |
| Aljex | Brokerage loads | Export until Capital Logistics Group moves to Alvys | Interim |
| Outlook / Teams | Brief: replies waiting, stuck threads | Microsoft Graph | To build |
| Sage | Invoices, AR | CSV | Manual weekly |
| Tenstreet | Applicants | Webhook | Pending approval |
| Triumph | Payments | API after go-live | ~Jan 2027 |

Refresh: operations panels every 15 min; finance nightly. Every tile shows its last refresh time and links to its records.

## 9. Data model (Supabase migration)

```sql
create table brain_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  panel_key text not null,            -- 'page', 'brief', 'dispatch_fleet', 'brokerage', 'customers', 'finance', 'safety_people', 'maintenance'
  can_view boolean not null default false,
  granted_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  unique (user_id, panel_key)
);

create table brain_customers (
  customer_id text not null,          -- source-system customer id
  entity text not null check (entity in ('clg_transportation','capital_logistics_group')),
  display_name text not null,
  on_dashboard boolean not null default false,
  is_top boolean not null default false,
  sort_order int,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (customer_id, entity)
);

create table agents (
  key text primary key,
  department text not null,
  entity text,
  file_path text not null,
  runs_in text not null check (runs_in in ('clg_os','alvys_foundry','claude')),
  schedule text,
  last_run_at timestamptz,
  last_status text check (last_status in ('ok','failed','not_live')),
  owner uuid references auth.users(id)
);

create table brain_briefs (
  id uuid primary key default gen_random_uuid(),
  brief_date date not null,
  generated_at timestamptz not null default now(),
  items jsonb not null                -- [{list:'closed'|'stuck'|'needs_call', text, entity, panel_key, source_url, rank}]
);

create table brain_audit_log (
  id bigserial primary key,
  actor uuid references auth.users(id),
  action text not null,
  target jsonb,
  at timestamptz not null default now()
);
```

RLS: a user reads a panel's data only if `brain_access` has `can_view = true` for that `panel_key` and for `'page'`. Only the owner role writes `brain_access` and `brain_customers`. Brief items filtered by the reader's panel access.

## 10. Governance rules

- Entities never combined without a label.
- Silver Moon Transportation excluded from all figures.
- Loads dated after today excluded.
- No thresholds or red/amber/green without governance sign-off → show **Pending**, neutral color.
- Lead-time numbers hidden until the Alvys report-scoping bug is fixed upstream.
- Missing data shows a labeled placeholder, never blank or zero.
- KPI thresholds never invented in code.

## 11. Build phases

1. **First live build:** `/brain`, tables + RLS, Settings (users + customers), morning brief, Dispatch & Fleet and Brokerage live; other four panels as labeled placeholders.
2. **Remaining panels:** Customers, Finance, Safety & People, Maintenance; agent registry chips.
3. **Map and delivery:** department map; optional 7:00 brief by Teams/email.
4. **Tune from use:** after 2–3 weeks live, cut unused tiles, add what's missing.
