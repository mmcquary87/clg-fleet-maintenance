import { useEffect, useState } from "react";
import { Loader2, Pencil, Trash2, Download, Paperclip } from "lucide-react";
import { attachmentCounts } from "../../hooks/useIncidentAttachments";
import { Button, Eyebrow, Input, Select, StatBlock, StatusPill, Table } from "../../ds";
import { useDriverIncidents } from "../../hooks/useDriverIncidents";
import { useDriverNames } from "../../hooks/useDriverNames";
import LogIncidentForm from "./LogIncidentForm";
import EditIncidentForm from "./EditIncidentForm";
import SpeedingCoachingSuggestions from "./SpeedingCoachingSuggestions";
import { APPEAL_STATUSES, COACHING_STAGES, SEVERITIES } from "../../lib/accountabilityEnums";
import { downloadCsv } from "../../lib/exportCsv";

const SEVERITY_TONE = { Minor: "neutral", Moderate: "yellow", Heavy: "red", Severe: "red" };
const FINE_TONE = { Yes: "red", No: "neutral", Review: "yellow" };
const SEVERITY_ORDER = ["Minor", "Moderate", "Heavy", "Severe"];
const PANEL_STYLE = { background: "var(--clg-surface-card)", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: 16 };

function fmtDate(d) {
  return d ? new Date(d + "T00:00:00").toLocaleDateString() : "—";
}

// Horizontal bar list -- same visual language as Driver Safety's "Where the
// points go" panel, reused here for both the coaching-stage and
// violation-family breakdowns instead of two near-identical components.
function BreakdownBars({ title, items }) {
  const total = items.reduce((sum, i) => sum + i.count, 0);
  return (
    <div style={PANEL_STYLE}>
      <Eyebrow style={{ marginBottom: 12 }}>{title}</Eyebrow>
      {items.every((i) => i.count === 0) ? (
        <div style={{ fontSize: 13, color: "var(--clg-text-muted)" }}>No incidents logged yet.</div>
      ) : (
        items.map((i) => (
          <div key={i.label} style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 4 }}>
              <span>{i.label}</span>
              <span style={{ fontWeight: 700, color: "var(--clg-text-heading)" }}>{i.count}</span>
            </div>
            <div style={{ width: "100%", height: 8, borderRadius: 4, background: "var(--clg-surface-subtle)" }}>
              <div style={{ width: `${total > 0 ? (i.count / total) * 100 : 0}%`, height: "100%", borderRadius: 4, background: "var(--clg-navy)" }} />
            </div>
          </div>
        ))
      )}
    </div>
  );
}

// Same bar-chart shape as Driver Safety's fleet trend chart, scaled to the
// month with the most incidents instead of a fixed 0-100 score axis.
function MonthlyTrendChart({ monthly }) {
  const max = Math.max(1, ...monthly.map((m) => m.count));
  return (
    <div style={PANEL_STYLE}>
      <Eyebrow style={{ marginBottom: 12 }}>Monthly incidents · trailing 12 months</Eyebrow>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 140 }}>
        {monthly.map((m, i) => (
          <div key={m.key} title={`${m.label} — ${m.count}`} style={{ flex: "1 0 10px", display: "flex", flexDirection: "column", alignItems: "center", height: "100%" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: "var(--clg-text-heading)", marginBottom: 2, visibility: m.count > 0 ? "visible" : "hidden" }}>
              {m.count}
            </div>
            <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "flex-end" }}>
              <div style={{
                width: "100%", height: `${(m.count / max) * 100}%`, minHeight: 2, borderRadius: "3px 3px 0 0",
                background: i === monthly.length - 1 ? "var(--clg-navy)" : "var(--clg-mercury)",
              }} />
            </div>
            <div style={{ fontSize: 9.5, color: "var(--clg-text-muted)", marginTop: 4 }}>{m.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

const STAGE_TONE = (stage) => {
  const i = COACHING_STAGES.indexOf(stage);
  return i >= 3 ? "red" : i === 2 ? "yellow" : "neutral";
};

// One row per driver: all-time records next to what is still counting now
// (active points, current stage), what they repeat, and where they stand on score.
// Clicking a name filters the incident list below to that driver.
function DriversOverview({ drivers, onSelectDriver }) {
  const [sortBy, setSortBy] = useState("records");
  const [sortDir, setSortDir] = useState("desc");
  const [showAll, setShowAll] = useState(false);

  const onSort = (key) => {
    if (key === sortBy) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(key); setSortDir(key === "driver_name" || key === "topFamily" ? "asc" : "desc"); }
  };

  const sorted = [...drivers].sort((a, b) => {
    const av = a[sortBy], bv = b[sortBy];
    // Missing values sort last either way.
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    const cmp = typeof av === "string" ? av.localeCompare(bv) : av - bv;
    return (sortDir === "asc" ? cmp : -cmp) || b.records - a.records;
  });
  const visible = showAll ? sorted : sorted.slice(0, 10);

  const rows = visible.map((d, i) => ({
    rank: i + 1,
    driver_name: (
      <button
        type="button"
        onClick={() => onSelectDriver(d.driver_name)}
        title="Show this driver's incidents below"
        style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--clg-royal)", fontWeight: 600, fontSize: "inherit", fontFamily: "inherit", textAlign: "left", whiteSpace: "nowrap", textDecoration: "underline", textDecorationColor: "var(--clg-border-default)" }}
      >
        {d.driver_name}
      </button>
    ),
    records: (
      <span>
        <strong>{d.records}</strong>
        <span style={{ color: "var(--clg-text-muted)", fontSize: 11.5 }}> · {d.last60} in 60d</span>
      </span>
    ),
    activePoints: d.activePoints > 0 ? d.activePoints : <span style={{ color: "var(--clg-text-muted)" }}>0</span>,
    stageRank: d.currentStage
      ? <StatusPill tone={STAGE_TONE(d.currentStage)}>{d.currentStage}</StatusPill>
      : <span style={{ color: "var(--clg-text-muted)" }} title="Everything has rolled off">—</span>,
    topFamily: d.topFamily ? `${d.topFamily} (${d.topFamilyCount})` : "—",
    lastDate: d.lastDate
      ? <span>{fmtDate(d.lastDate)}<div style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>{d.lastInfraction}</div></span>
      : "—",
    score: d.score != null
      ? (
        <span style={{ color: d.fleetAvg != null && d.score < d.fleetAvg ? "var(--clg-ruby)" : undefined, fontWeight: 600 }}>
          {d.score.toFixed(1)}
          {d.fleetAvg != null && <span style={{ color: "var(--clg-text-muted)", fontWeight: 400, fontSize: 11.5 }}> · avg {d.fleetAvg.toFixed(1)}</span>}
        </span>
      )
      : <span style={{ color: "var(--clg-text-muted)" }}>No score</span>,
    flags: (d.fineEligible > 0 || d.pendingAppeals > 0)
      ? (
        <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
          {d.fineEligible > 0 && <StatusPill tone="red">{d.fineEligible} fine eligible</StatusPill>}
          {d.pendingAppeals > 0 && <StatusPill tone="yellow">{d.pendingAppeals} appeal pending</StatusPill>}
        </span>
      )
      : "",
  }));

  return (
    <div style={PANEL_STYLE}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8 }}>
        <Eyebrow>Drivers</Eyebrow>
        {drivers.length > 10 && (
          <Button size="sm" variant="outline" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show top 10" : `Show all ${drivers.length}`}
          </Button>
        )}
      </div>
      {drivers.length === 0 ? (
        <div style={{ fontSize: 13, color: "var(--clg-text-muted)" }}>No incidents logged yet.</div>
      ) : (
        <>
          <Table
            mobile="cards"
            columns={[
              { key: "rank", label: "#", align: "right", sortable: false },
              { key: "driver_name", label: "Driver" },
              { key: "records", label: "Records", align: "right" },
              { key: "activePoints", label: "Active points", align: "right" },
              { key: "stageRank", label: "Current stage" },
              { key: "topFamily", label: "Main category" },
              { key: "lastDate", label: "Last incident" },
              { key: "score", label: "Score" },
              { key: "flags", label: "Flags", sortable: false },
            ]}
            rows={rows}
            sortBy={sortBy}
            sortDir={sortDir}
            onSort={onSort}
          />
          <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginTop: 8 }}>
            Active points and current stage count only incidents still inside their rollover window (60 days for most). Click a driver to filter the list below.
          </div>
        </>
      )}
    </div>
  );
}

const COLUMNS = [
  { key: "event_date", label: "Date" },
  { key: "driver_name", label: "Driver" },
  { key: "infractionCell", label: "Infraction" },
  { key: "severityCell", label: "Severity" },
  { key: "coaching_stage", label: "Stage" },
  { key: "fineCell", label: "Fine eligible" },
  { key: "appeal_status", label: "Appeal" },
  { key: "issued_by", label: "Issued by" },
  { key: "actionsCell", label: "", align: "right" },
];

const EMPTY_FILTERS = {
  from: "", to: "", driver: "", driverStatus: "", infraction: "", severity: "", stage: "", fine: "", appeal: "", issuedBy: "",
};
const FILTER_CTRL = { padding: "6px 8px", fontSize: 12 };
const FILTER_SELECT = { padding: "6px 24px 6px 8px", fontSize: 12 };

function distinct(incidents, key) {
  return Array.from(new Set(incidents.map((i) => i[key]).filter(Boolean))).sort((a, b) => String(a).localeCompare(String(b)));
}

function applyFilters(incidents, f) {
  const driver = f.driver.trim().toLowerCase();
  return incidents.filter((i) =>
    (!f.from || i.event_date >= f.from) &&
    (!f.to || i.event_date <= f.to) &&
    (!driver || (i.driver_name ?? "").toLowerCase().includes(driver)) &&
    (!f.driverStatus || (f.driverStatus === "active" ? i.driver_is_active === true : i.driver_is_active !== true)) &&
    (!f.infraction || i.infraction_name === f.infraction) &&
    (!f.severity || i.severity === f.severity) &&
    (!f.stage || i.coaching_stage === f.stage) &&
    (!f.fine || i.fine_eligibility === f.fine) &&
    (!f.appeal || i.appeal_status === f.appeal) &&
    (!f.issuedBy || i.issued_by === f.issuedBy));
}

export default function AccountabilityView({ session }) {
  const { incidents, totals, loading, error, reload, deleteIncident } = useDriverIncidents();
  const { options: activeDrivers } = useDriverNames({ activeOnly: true });
  const [showForm, setShowForm] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [editing, setEditing] = useState(null); // { id, driver_name }
  const [attCounts, setAttCounts] = useState({}); // incident id -> number of attached emails / photos / PDFs
  useEffect(() => {
    let live = true;
    attachmentCounts(incidents.map((i) => i.id)).then((c) => { if (live) setAttCounts(c); });
    return () => { live = false; };
  }, [incidents, editing]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const setFilter = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  const onDelete = async (incident) => {
    if (!window.confirm(`Delete this ${incident.infraction_name} record for ${incident.driver_name}? This can't be undone.`)) return;
    setDeletingId(incident.id);
    setDeleteError(null);
    try {
      await deleteIncident(incident.id);
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      setDeletingId(null);
    }
  };

  // Only the very first load replaces the page with a spinner: a reload after
  // logging an incident must not unmount the page (it collapsed the speeding
  // suggestions panel and lost the reviewer's place after every confirm).
  if (loading && incidents.length === 0) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "60px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
        <Loader2 size={16} className="spin" /> Loading accountability records…
      </div>
    );
  }

  const filtered = applyFilters(incidents, filters);
  const filtersActive = Object.values(filters).some(Boolean);
  const selectFilter = (key, label, options) => (
    <Select aria-label={`Filter by ${label}`} value={filters[key]} onChange={setFilter(key)} placeholder="All" options={options} style={FILTER_SELECT} />
  );
  const columns = COLUMNS.map((c) => {
    switch (c.key) {
      case "event_date":
        return { ...c, filter: (
          <div style={{ display: "grid", gap: 4, minWidth: 130 }}>
            <Input type="date" aria-label="Date from" title="From" value={filters.from} max={filters.to || undefined} onChange={setFilter("from")} style={FILTER_CTRL} />
            <Input type="date" aria-label="Date to" title="To" value={filters.to} min={filters.from || undefined} onChange={setFilter("to")} style={FILTER_CTRL} />
          </div>
        ) };
      case "driver_name":
        return { ...c, filter: (
          <div style={{ display: "grid", gap: 4, minWidth: 130 }}>
            <Input type="search" aria-label="Filter by Driver" placeholder="Search…" value={filters.driver} onChange={setFilter("driver")} style={FILTER_CTRL} />
            <Select
              aria-label="Show active or inactive drivers"
              value={filters.driverStatus}
              onChange={setFilter("driverStatus")}
              placeholder="Active & inactive"
              options={[{ value: "active", label: "Active drivers" }, { value: "inactive", label: "Inactive drivers" }]}
              style={FILTER_SELECT}
            />
          </div>
        ) };
      case "infractionCell": return { ...c, filter: selectFilter("infraction", "Infraction", distinct(incidents, "infraction_name")) };
      case "severityCell": return { ...c, filter: selectFilter("severity", "Severity", SEVERITIES) };
      case "coaching_stage": return { ...c, filter: selectFilter("stage", "Stage", COACHING_STAGES) };
      case "fineCell": return { ...c, filter: selectFilter("fine", "Fine eligible", Object.keys(FINE_TONE)) };
      case "appeal_status": return { ...c, filter: selectFilter("appeal", "Appeal", APPEAL_STATUSES) };
      case "issued_by": return { ...c, filter: selectFilter("issuedBy", "Issued by", distinct(incidents, "issued_by")) };
      default: return c;
    }
  });

  // Incidents saved from one coaching call share coaching_call_id: keep them
  // together in the list and tag them so the bundling is visible.
  const callSize = new Map();
  incidents.forEach((i) => { if (i.coaching_call_id) callSize.set(i.coaching_call_id, (callSize.get(i.coaching_call_id) ?? 0) + 1); });
  const ordered = [...filtered].sort((a, b) =>
    (b.event_date ?? "").localeCompare(a.event_date ?? "") ||
    (a.coaching_call_id ?? a.id).localeCompare(b.coaching_call_id ?? b.id));

  const exportIncidents = () => {
    downloadCsv(`driver-accountability-${new Date().toISOString().slice(0, 10)}.csv`, ordered, [
      { label: "Date", value: (i) => i.event_date || "" },
      { label: "Driver", value: (i) => i.driver_name || "" },
      { label: "Infraction", value: (i) => i.infraction_name || "" },
      { label: "Severity", value: (i) => i.severity || "" },
      { label: "Stage", value: (i) => i.coaching_stage || "" },
      { label: "Fine eligible", value: (i) => i.fine_eligibility || "" },
      { label: "Appeal", value: (i) => i.appeal_status || "" },
      { label: "Issued by", value: (i) => i.issued_by || "" },
    ]);
  };

  const rows = ordered.map((i) => ({
    ...i,
    infractionCell: (
      <span>
        {i.infraction_name}
        {callSize.get(i.coaching_call_id) > 1 && (
          <span
            title={`Covered on one coaching call with ${callSize.get(i.coaching_call_id) - 1} other infraction${callSize.get(i.coaching_call_id) === 2 ? "" : "s"}. Same-category infractions on a call count as one step.`}
            style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: "var(--clg-royal)", background: "var(--clg-surface-subtle)", border: "1px solid var(--clg-border-default)", borderRadius: 999, padding: "1px 7px", whiteSpace: "nowrap" }}
          >
            Call · {callSize.get(i.coaching_call_id)} together
          </span>
        )}
      </span>
    ),
    event_date: fmtDate(i.event_date),
    severityCell: <StatusPill tone={SEVERITY_TONE[i.severity] || "neutral"}>{i.severity}</StatusPill>,
    fineCell: <StatusPill tone={FINE_TONE[i.fine_eligibility] || "neutral"}>{i.fine_eligibility}</StatusPill>,
    actionsCell: (
      <span style={{ display: "inline-flex", gap: 2, alignItems: "center" }}>
      {attCounts[i.id] > 0 && (
        <button
          onClick={() => {
            setShowForm(false);
            setEditing({ id: i.id, driver_name: i.driver_name });
            setTimeout(() => document.getElementById("edit-incident")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
          }}
          title={`${attCounts[i.id]} attachment${attCounts[i.id] === 1 ? "" : "s"} — open`}
          aria-label={`${attCounts[i.id]} attachments on ${i.infraction_name} for ${i.driver_name}`}
          style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", padding: 4, display: "inline-flex", alignItems: "center", gap: 2, fontSize: 11.5, fontWeight: 700 }}
        >
          <Paperclip size={14} />{attCounts[i.id]}
        </button>
      )}
      <button
        onClick={() => {
          setShowForm(false);
          setEditing({ id: i.id, driver_name: i.driver_name });
          setTimeout(() => document.getElementById("edit-incident")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
        }}
        title="Edit incident"
        aria-label={`Edit ${i.infraction_name} for ${i.driver_name}`}
        style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", padding: 4 }}
      >
        <Pencil size={15} />
      </button>
      <button
        onClick={() => onDelete(i)}
        disabled={deletingId === i.id}
        title="Delete incident"
        style={{ background: "none", border: "none", cursor: deletingId === i.id ? "default" : "pointer", color: "var(--clg-ruby)", padding: 4 }}
      >
        {deletingId === i.id ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
      </button>
      </span>
    ),
  }));

  return (
    <div style={{ fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", padding: "24px 28px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <div>
          <Eyebrow>Driver accountability</Eyebrow>
          <h2 style={{ fontSize: 24, marginTop: 4 }}>
            {totals.totalIncidents} logged incident{totals.totalIncidents === 1 ? "" : "s"}
          </h2>
        </div>
        {!showForm && <Button onClick={() => { setEditing(null); setShowForm(true); }}>Log incident</Button>}
      </div>

      {(error || deleteError) && (
        <div style={{ padding: 16, background: "#FBEAEB", color: "var(--clg-ruby)", fontSize: 13, marginTop: 16 }}>{error || deleteError}</div>
      )}

      {editing && (
        <div id="edit-incident" style={{ marginTop: 20 }}>
          <EditIncidentForm
            key={editing.id}
            incidentId={editing.id}
            driverName={editing.driver_name}
            onCancel={() => setEditing(null)}
            onSaved={() => { setEditing(null); reload(); }}
          />
        </div>
      )}

      {showForm && (
        <div style={{ marginTop: 20 }}>
          <LogIncidentForm
            session={session}
            onCancel={() => setShowForm(false)}
            onSaved={() => { setShowForm(false); reload(); }}
          />
        </div>
      )}

      <SpeedingCoachingSuggestions session={session} onLogged={reload} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginTop: 20 }}>
        <div style={PANEL_STYLE}>
          <StatBlock align="left" value={activeDrivers.length} label="Total drivers" />
        </div>
        <div style={PANEL_STYLE}>
          <StatBlock align="left" value={totals.totalIncidents} label="Coaching records" />
        </div>
        <div style={PANEL_STYLE}>
          <StatBlock align="left" value={totals.fineEligibleCount} label="Fine eligible" note="across logged incidents" />
        </div>
        <div style={PANEL_STYLE}>
          <StatBlock align="left" value={totals.finalWarningCount} label="Final warnings" />
        </div>
        <div style={{ ...PANEL_STYLE, borderTop: totals.terminationCount > 0 ? "3px solid var(--clg-scarlet)" : undefined }}>
          <StatBlock align="left" value={totals.terminationCount} label="Terminations" />
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginTop: 14 }}>
        <div style={PANEL_STYLE}>
          <StatBlock align="left" value={totals.reviewCount} label="Needs review" note="score or fleet average missing" />
        </div>
        <div style={PANEL_STYLE}>
          <StatBlock align="left" value={totals.pendingAppealsCount} label="Pending appeals" />
        </div>
        <div style={PANEL_STYLE}>
          <Eyebrow style={{ marginBottom: 8 }}>By severity</Eyebrow>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {SEVERITY_ORDER.map((s) => (
              <StatusPill key={s} tone={SEVERITY_TONE[s]}>{s} {totals.severityCounts[s]}</StatusPill>
            ))}
          </div>
        </div>
      </div>

      <Eyebrow style={{ marginTop: 24, display: "block" }}>Fleet summary</Eyebrow>
      <div className="clg-stack-phone" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 10 }}>
        <BreakdownBars
          title="By coaching stage"
          items={Object.entries(totals.coachingStageCounts).map(([label, count]) => ({ label, count }))}
        />
        <BreakdownBars title="By violation family" items={totals.violationFamilyCounts} />
      </div>
      <div style={{ marginTop: 14 }}>
        <MonthlyTrendChart monthly={totals.monthlyTrend} />
      </div>
      <div style={{ marginTop: 14 }}>
        <DriversOverview
          drivers={totals.driverSummaries}
          onSelectDriver={(name) => {
            setFilters({ ...EMPTY_FILTERS, driver: name });
            requestAnimationFrame(() => document.getElementById("incident-list")?.scrollIntoView({ behavior: "smooth", block: "start" }));
          }}
        />
      </div>

      <div id="incident-list" style={{ marginTop: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 6, fontSize: 12.5, color: "var(--clg-text-muted)" }}>
          <span>{filtersActive ? `Showing ${filtered.length} of ${incidents.length} incidents` : `${incidents.length} incident${incidents.length === 1 ? "" : "s"}`}</span>
          <span style={{ display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
            {filtersActive && <Button size="sm" variant="outline" onClick={() => setFilters(EMPTY_FILTERS)}>Clear filters</Button>}
            <Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={ordered.length === 0} onClick={exportIncidents}>Export CSV</Button>
          </span>
        </div>
        <Table mobile="cards" columns={columns} rows={rows} />
        {incidents.length === 0 ? (
          <div style={{ padding: "24px 0", color: "var(--clg-text-muted)", fontSize: 13, textAlign: "center" }}>
            No incidents logged yet.
          </div>
        ) : filtered.length === 0 && (
          <div style={{ padding: "24px 0", color: "var(--clg-text-muted)", fontSize: 13, textAlign: "center" }}>
            No incidents match these filters.
          </div>
        )}
      </div>
    </div>
  );
}
