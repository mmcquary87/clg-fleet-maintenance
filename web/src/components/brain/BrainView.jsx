import { useState } from "react";
import { Brain, Loader2, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, Card, FilterChip, Page, PageHeader } from "../../ds";
import { useBrain } from "../../hooks/useBrain";

// Company Brain: the leadership page for CLG Transportation and Capital Logistics Group. Read-only -- nothing here
// sends, quotes or changes a record. Rules (COMPANY_BRAIN_SPEC section 10): every number is labelled with its entity,
// missing data is a labelled placeholder (never blank or zero), no colour judgement without an approved threshold.
const ENTITY_LABEL = { clg_transportation: "CLG Transportation", capital_logistics_group: "Capital Logistics Group" };
const ENTITY_FILTERS = [
  { id: "all", label: "All" },
  { id: "clg_transportation", label: "CLG Transportation" },
  { id: "capital_logistics_group", label: "Capital Logistics Group" },
];
const LIST_TITLE = { closed: "Closed", stuck: "Stuck", needs_call: "Needs your call" };

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const money = (n) => `$${Math.round(Number(n || 0)).toLocaleString("en-US")}`;
const label = { fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" };
const muted = { fontSize: 12, color: "var(--clg-text-muted)" };

function Tile({ value, name, note, link, onClick, accent }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-label={onClick ? `${name}: ${link || "open"}` : undefined}
      style={{
        textAlign: "left", font: "inherit", cursor: onClick ? "pointer" : "default", display: "block", width: "100%",
        background: "var(--clg-surface, #fff)", border: "1px solid var(--clg-border, #E1E5EC)", borderRadius: 10,
        padding: "12px 14px", ...(accent ? { borderColor: "var(--clg-scarlet, #D7263D)" } : null),
      }}
    >
      <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 28, lineHeight: 1.1, color: accent ? "var(--clg-scarlet, #D7263D)" : "var(--clg-navy)", fontVariantNumeric: "tabular-nums" }}>{value}</div>
      <div style={{ ...label, marginTop: 6 }}>{name}</div>
      {note && <div style={{ ...muted, marginTop: 4 }}>{note}</div>}
    </Tag>
  );
}

// A value that may be missing: always a labelled placeholder, never blank or zero.
const val = (v, why) => (v === null || v === undefined ? { value: "—", note: why } : { value: v });

function Panel({ title, entity, asOf, children }) {
  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 16, color: "var(--clg-navy)" }}>{title}</div>
        {entity && <Badge tone="outline">{ENTITY_LABEL[entity]}</Badge>}
      </div>
      {children}
      {asOf && <div style={muted}>Refreshed {fmtTime(asOf.refreshed_at)} · data as of {fmtTime(asOf.data_as_of)} ET</div>}
    </Card>
  );
}

function ComingSoon({ title, tiles, source }) {
  return (
    <Panel title={title}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10 }}>
        {tiles.map((t) => <Tile key={t} value="—" name={t} note="Not connected yet" />)}
      </div>
      <div style={muted}>Coming soon. Data source: {source}.</div>
    </Panel>
  );
}

function Brief({ brief, entityFilter, onNavigate, isOwner, building, onBuild, buildError }) {
  const items = (brief?.items ?? []).filter((i) => entityFilter === "all" || i.entity === entityFilter);
  const empty = brief?.empty;
  return (
    <Card style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <div>
          <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 16, color: "var(--clg-navy)" }}>Morning brief</div>
          <div style={muted}>
            {empty || !brief ? "No brief has been built yet" : `Built ${fmtTime(brief.generated_at)} ET${brief.summarized ? "" : " · plain facts (summary unavailable)"}`}
            {" · "}built weekdays 6:30 AM ET
          </div>
        </div>
        {isOwner && (
          <Button variant="secondary" size="sm" onClick={onBuild} disabled={building}>
            {building ? <Loader2 size={14} /> : <RefreshCw size={14} />} {building ? "Building…" : "Refresh brief"}
          </Button>
        )}
      </div>
      {buildError && <Alert tone="critical" style={{ marginBottom: 10 }}>{buildError}</Alert>}
      {brief?.error ? (
        <div style={muted}>You don't have access to the morning brief.</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
          {Object.keys(LIST_TITLE).map((k) => {
            const rows = items.filter((i) => i.list === k);
            return (
              <div key={k}>
                <div style={{ ...label, marginBottom: 6, color: k === "needs_call" ? "var(--clg-scarlet, #D7263D)" : "var(--clg-text-brand)" }}>{LIST_TITLE[k]} ({rows.length})</div>
                {rows.length === 0 ? (
                  <div style={muted}>{empty || !brief ? "No brief yet" : "Nothing in this list"}</div>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                    {rows.map((i) => (
                      <li key={`${i.list}-${i.rank}`} style={{ fontSize: 13.5, lineHeight: 1.4 }}>
                        <div>{i.text}</div>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 2, flexWrap: "wrap" }}>
                          <span style={muted}>{ENTITY_LABEL[i.entity]}{i.dollars > 0 ? ` · ${money(i.dollars)}` : ""}</span>
                          {i.source_url && (
                            <button type="button" onClick={() => onNavigate?.(i.source_url)} style={{ all: "unset", cursor: "pointer", fontSize: 12, color: "var(--clg-royal)", textDecoration: "underline" }}>
                              Open
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function FleetPanel({ d, onNavigate }) {
  if (d?.error) return <Panel title="Dispatch & Fleet"><div style={muted}>You don't have access to this panel.</div></Panel>;
  return (
    <Panel title="Dispatch & Fleet" entity="clg_transportation" asOf={d}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10 }}>
        <Tile {...val(d?.trucks_short_today, "No market data")} name="Trucks short today" link="Pressure" onClick={() => onNavigate("dispatchPressure")} />
        <Tile {...val(d?.drivers_with_hours, "No driver data")} name="Drivers with hours" link="Drivers" onClick={() => onNavigate("dispatchDrivers")} />
        <Tile {...val(d?.load_board_issues, "No board data")} name="Load-board issues" link="Board cleanup" onClick={() => onNavigate("dispatchCleanup")} />
      </div>
      <div>
        <div style={{ ...label, marginBottom: 6 }}>Market balance today</div>
        {(d?.markets ?? []).length === 0 ? (
          <div style={muted}>No markets with demand today</div>
        ) : (
          <div style={{ display: "grid", gap: 4 }}>
            {d.markets.map((m) => (
              <div key={m.market} style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, gap: 8 }}>
                <span>{m.market}</span>
                <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--clg-text-muted)" }}>need {m.need} · have {m.have} · short {m.gap}</span>
              </div>
            ))}
          </div>
        )}
        <div style={{ ...muted, marginTop: 6 }}>Counts only — no good/bad rating until thresholds are approved.</div>
      </div>
    </Panel>
  );
}

function BrokeragePanel({ d, onNavigate }) {
  if (d?.error) return <Panel title="Brokerage"><div style={muted}>You don't have access to this panel.</div></Panel>;
  const hasData = d?.has_data;
  return (
    <Panel title="Brokerage" entity="capital_logistics_group" asOf={d}>
      {!hasData && <div style={muted}>No Capital Logistics Group loads in the last 14 days — nothing to show yet.</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10 }}>
        <Tile {...val(hasData ? d.loads_covered_today : null, "No loads")} name="Loads covered today" link="Tracking" onClick={() => onNavigate("tracking")} />
        <Tile value="Pending" name="Margin %" note={d?.margin_note ?? "No brokerage transactions yet"} />
        <Tile {...val(hasData ? d.loads_not_tracking : null, "No loads")} name="Loads not tracking" note={hasData ? "In transit, no check call on record" : undefined} link="Tracking" onClick={() => onNavigate("tracking")} />
      </div>
      <div>
        <div style={{ ...label, marginBottom: 6 }}>Uncovered loads (due today or earlier)</div>
        {(d?.uncovered ?? []).length === 0 ? (
          <div style={muted}>{hasData ? "No uncovered loads" : "No data"}</div>
        ) : (
          <div style={{ display: "grid", gap: 4 }}>
            {d.uncovered.map((l) => (
              <div key={l.load_number} style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, gap: 8, flexWrap: "wrap" }}>
                <span>{l.load_number} · {l.customer} · {l.pickup_city ?? "?"} → {l.delivery_city ?? "?"}</span>
                <span style={{ color: "var(--clg-text-muted)", fontVariantNumeric: "tabular-nums" }}>{l.rate ? money(l.rate) : "no rate"}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

export default function BrainView({ isOwner, panels, onNavigate }) {
  const { header, fleet, brokerage, brief, loading, error, building, reload, buildBrief } = useBrain();
  const [entity, setEntity] = useState("all");
  const [buildError, setBuildError] = useState(null);
  const show = (e) => entity === "all" || entity === e;

  const onBuild = async () => { setBuildError(null); setBuildError(await buildBrief()); };

  const jobs = header?.agent_jobs_today;
  return (
    <Page maxWidth={1180}>
      <PageHeader
        eyebrow="Company Brain"
        title="Leadership view"
        icon={<Brain size={22} />}
        lede="Read-only. Nothing on this page sends, quotes or changes a record."
        actions={
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={muted}>Updated {fmtTime(fleet?.refreshed_at ?? header?.refreshed_at)} ET · refreshes every 15 min</span>
            <Button variant="secondary" size="sm" onClick={reload}><RefreshCw size={14} /> Refresh</Button>
          </div>
        }
      />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }} role="group" aria-label="Entity">
        {ENTITY_FILTERS.map((f) => (
          <FilterChip key={f.id} active={entity === f.id} onClick={() => setEntity(f.id)}>{f.label}</FilterChip>
        ))}
      </div>

      {error && <Alert tone="critical" style={{ marginBottom: 12 }}>{error}</Alert>}
      {loading && <div style={{ ...muted, marginBottom: 12 }}><Loader2 size={14} /> Loading…</div>}

      {header && !header.error && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 16 }}>
          <Tile value={header.departments} name="Departments" note="Two live, four coming" />
          <Tile value={header.agents_total ? `${header.agents_active} of ${header.agents_total}` : "—"} name="Agents active" note={header.agents_total ? "Agents with a successful run on record" : "No agents registered"} />
          <Tile value={jobs ?? "—"} name="Agent jobs today" note={jobs == null ? header.agent_jobs_note : undefined} />
          <Tile value={header.needs_your_call} name="Needs your call" note="From the morning brief" accent={header.needs_your_call > 0} />
        </div>
      )}

      <Brief brief={brief} entityFilter={entity} onNavigate={onNavigate} isOwner={isOwner} building={building} onBuild={onBuild} buildError={buildError} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
        {show("clg_transportation") && (panels?.dispatch_fleet || isOwner) && <FleetPanel d={fleet} onNavigate={onNavigate} />}
        {show("capital_logistics_group") && (panels?.brokerage || isOwner) && <BrokeragePanel d={brokerage} onNavigate={onNavigate} />}
        <ComingSoon title="Customers" tiles={["Top customers", "Revenue by customer", "Loads by customer"]} source="Alvys loads, grouped by customer name (selection in Settings)" />
        <ComingSoon title="Finance" tiles={["Revenue", "Open invoices", "Chargebacks"]} source="Intacct export and chargeback tables" />
        <ComingSoon title="Safety & People" tiles={["Drivers under 80", "Open coaching items", "Open accountability items"]} source="Driver scorecard, coaching and accountability tables" />
        <ComingSoon title="Maintenance" tiles={["Units down", "Open work orders", "Maintenance spend"]} source="Work orders and units tables" />
      </div>
    </Page>
  );
}
