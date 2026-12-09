import { useMemo, useState } from "react";
import { ChevronLeft, Download, Loader2 } from "lucide-react";
import { Alert, Button, Input, Select, StatBlock, StatusPill, Table } from "../../ds";
import DateRangeFilter from "../DateRangeFilter";
import MidTripFormView from "../shared/MidTripFormView";
import AnnualReportView from "../shared/AnnualReportView";
import { useFiledMidTripInspections } from "../../hooks/useFiledMidTripInspections";
import { useFiledAnnualInspections } from "../../hooks/useFiledAnnualInspections";
import { downloadCsv } from "../../lib/exportCsv";
import { useInspectionDueDates } from "../../hooks/useInspectionDueDates";
import { unitNextDue, daysUntil, latestIds, statusBand, STATUS_BANDS } from "../../lib/inspectionDue";
import NextDueCell from "./NextDueCell";

const PANEL_STYLE = { background: "var(--clg-surface-card)", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: 16 };
const KIND_LABEL = { annual: "Annual", midtrip: "Mid-trip" };
const TONE = { passed: "green", repaired: "yellow", failed: "red" };

function fmtDate(d) {
  return d ? new Date(d + "T00:00:00").toLocaleDateString() : "—";
}

// Pill text depends on the kind: an annual that fails is "not certified"; a mid-trip is "failed".
function resultLabel(r) {
  if (r.kind === "annual") {
    if (r.summary) return r.result === "failed" ? "Defects (summary)" : "Passed (summary)";
    return { passed: "Certified passed", repaired: "Passed after repair", failed: "Not certified" }[r.result];
  }
  return { passed: "Passed", repaired: "Passed after repair", failed: "Failed, not re-checked" }[r.result];
}

// Every inspection completed in CLGOS, annual and mid-trip together, newest first. Open one to see
// its completed form and print / save it as a PDF.
export default function AllInspectionsView() {
  const mid = useFiledMidTripInspections();
  const ann = useFiledAnnualInspections();
  const loading = mid.loading || ann.loading;
  const error = mid.error || ann.error;

  const [range, setRange] = useState(null);
  const [query, setQuery] = useState("");
  const [unitType, setUnitType] = useState("");
  const [result, setResult] = useState("");
  const [dueFilter, setDueFilter] = useState("");
  const [sortBy, setSortBy] = useState("inspected_at");
  const [sortDir, setSortDir] = useState("desc");
  const [open, setOpen] = useState(null); // { kind, id }

  const sched = useInspectionDueDates();
  const base = useMemo(() => [
    ...ann.inspections.map((i) => ({
      key: `annual:${i.id}`, kind: "annual", id: i.id, unitId: i.unit_id, inspected_at: i.inspected_at, unitNumber: i.unit?.number ?? null,
      unit_type: i.unit_type, result: i.result, summary: i.summary, flaggedCount: i.flaggedCount, who: i.inspector_name, raw: i,
    })),
    ...mid.inspections.map((i) => ({
      key: `midtrip:${i.id}`, kind: "midtrip", id: i.id, unitId: i.unit_id, inspected_at: i.inspected_at, unitNumber: i.unit?.number ?? null,
      unit_type: i.unit_type, result: i.result, summary: false, flaggedCount: i.flaggedCount, who: i.mechanic_name, raw: i,
    })),
  ], [ann.inspections, mid.inspections]);

  // Next due: only a unit's latest inspection of each kind carries it.
  const all = useMemo(() => {
    const latest = latestIds(base);
    return base.map((r) => {
      if (!latest.has(r.key)) return { ...r, nextDue: null, nextDueDays: null };
      const nextDue = unitNextDue(r.kind, sched.units.get(r.unitId), sched.alvys.get(`${r.kind}:${r.unitId}`), r.inspected_at);
      return { ...r, nextDue, nextDueDays: daysUntil(nextDue) };
    });
  }, [base, sched.units, sched.alvys]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((r) =>
      (!range?.start || r.inspected_at >= range.start) &&
      (!range?.end || r.inspected_at <= range.end) &&
      (!unitType || r.unit_type === unitType) &&
      (!result || r.result === result) &&
      (!dueFilter || statusBand(r.nextDueDays) === dueFilter) &&
      (!q || [r.unitNumber, r.who].some((v) => (v ?? "").toLowerCase().includes(q))));
  }, [all, range, query, unitType, result, dueFilter]);

  const sorted = useMemo(() => {
    const val = (r) => (sortBy === "unit" ? r.unitNumber : sortBy === "nextDue" ? r.nextDue : r[sortBy]);
    return [...filtered].sort((a, b) => {
      const av = val(a), bv = val(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp = typeof av === "string" ? av.localeCompare(bv, undefined, { numeric: true }) : av - bv;
      return (sortDir === "asc" ? cmp : -cmp) || b.inspected_at.localeCompare(a.inspected_at);
    });
  }, [filtered, sortBy, sortDir]);

  const onSort = (key) => {
    if (key === sortBy) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(key); setSortDir(key === "inspected_at" || key === "flaggedCount" ? "desc" : "asc"); }
  };

  const current = open ? all.find((r) => r.key === `${open.kind}:${open.id}`) : null;
  if (current) {
    return (
      <div style={{ fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", padding: "24px 28px", maxWidth: 960, margin: "0 auto" }}>
        <button onClick={() => setOpen(null)} style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", marginBottom: 14, fontSize: 13, padding: 0 }}>
          <ChevronLeft size={16} /> Back to inspections
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
          <h2 style={{ fontSize: 22 }}>Unit {current.unitNumber ?? "—"}</h2>
          <StatusPill tone={TONE[current.result]}>{resultLabel(current)}</StatusPill>
          <span style={{ fontSize: 13, color: "var(--clg-text-muted)" }}>
            {KIND_LABEL[current.kind]} inspection · {fmtDate(current.inspected_at)}{current.who ? ` · ${current.who}` : ""}
          </span>
          {current.nextDue && (
            <span style={{ fontSize: 13, color: "var(--clg-text-muted)", display: "inline-flex", alignItems: "center", gap: 6 }}>
              Next due {fmtDate(current.nextDue)} <NextDueCell.Pill days={current.nextDueDays} />
            </span>
          )}
        </div>
        {current.kind === "annual"
          ? <AnnualReportView inspection={current.raw} unitNumber={current.unitNumber} height={900} />
          : <MidTripFormView inspection={current.raw} unitNumber={current.unitNumber} height={820} />}
      </div>
    );
  }

  const count = (r) => all.filter((i) => i.result === r).length;
  const filtersActive = !!(range || query || unitType || result || dueFilter);

  const rows = sorted.map((r) => ({
    inspected_at: fmtDate(r.inspected_at),
    unit: <strong>{r.unitNumber ?? "—"}</strong>,
    kind: KIND_LABEL[r.kind],
    unit_type: r.unit_type ?? "—",
    result: <StatusPill tone={TONE[r.result]}>{resultLabel(r)}</StatusPill>,
    flaggedCount: r.flaggedCount > 0 ? r.flaggedCount : <span style={{ color: "var(--clg-text-muted)" }}>0</span>,
    nextDue: <NextDueCell date={r.nextDue} days={r.nextDueDays} />,
    who: r.who ?? "—",
    form: <Button size="sm" variant="outline" onClick={() => setOpen({ kind: r.kind, id: r.id })}>{r.kind === "annual" ? "View report" : "View form"}</Button>,
  }));

  const exportCsv = () => downloadCsv(`inspections-${new Date().toISOString().slice(0, 10)}.csv`, sorted, [
    { label: "Inspected", value: (r) => r.inspected_at },
    { label: "Unit", value: (r) => r.unitNumber },
    { label: "Inspection", value: (r) => KIND_LABEL[r.kind] },
    { label: "Type", value: (r) => r.unit_type },
    { label: "Result", value: (r) => resultLabel(r) },
    { label: "Flagged / repaired lines", value: (r) => r.flaggedCount },
    { label: "Next due", value: (r) => r.nextDue ?? "" },
    { label: "Inspector / mechanic", value: (r) => r.who },
  ]);

  if (loading) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "50px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
        <Loader2 size={16} className="spin" /> Loading inspections…
      </div>
    );
  }

  return (
    <div style={{ fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", padding: "8px 28px 40px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div style={{ fontSize: 13, color: "var(--clg-text-muted)", maxWidth: 620 }}>
          {all.length} inspection{all.length === 1 ? "" : "s"} completed in CLGOS ({ann.inspections.length} annual, {mid.inspections.length} mid-trip). Open one to see the full filed form, or print / save it as a PDF.
        </div>
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={sorted.length === 0} iconLeft={<Download size={14} />}>Export CSV</Button>
      </div>

      {error && <Alert tone="critical" title="Couldn't load inspections" style={{ marginTop: 16 }}>{error}</Alert>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginTop: 18 }}>
        <div style={PANEL_STYLE}><StatBlock align="left" value={all.length} label="Completed" /></div>
        <div style={PANEL_STYLE}><StatBlock align="left" value={count("passed")} label="Passed" /></div>
        <div style={PANEL_STYLE}><StatBlock align="left" value={count("repaired")} label="Passed after repair" /></div>
        <div style={{ ...PANEL_STYLE, borderTop: count("failed") > 0 ? "3px solid var(--clg-scarlet)" : undefined }}>
          <StatBlock align="left" value={count("failed")} label="Needs attention" note="failed or not certified" />
        </div>
      </div>

      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 18 }}>
        <DateRangeFilter onChange={setRange} defaultPresetId="all" />
      </div>
      <div className="clg-stack-phone" style={{ display: "grid", gridTemplateColumns: "minmax(200px, 1.4fr) 200px 210px 210px auto", gap: 12, alignItems: "center", marginTop: 12 }}>
        <Input type="search" aria-label="Search inspections" placeholder="Search unit or inspector…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Select aria-label="Filter by unit type" value={unitType} onChange={(e) => setUnitType(e.target.value)} placeholder="Trucks & trailers" options={[{ value: "Truck", label: "Trucks" }, { value: "Trailer", label: "Trailers" }]} />
        <Select aria-label="Filter by result" value={result} onChange={(e) => setResult(e.target.value)} placeholder="All results" options={[{ value: "passed", label: "Passed" }, { value: "repaired", label: "Passed after repair" }, { value: "failed", label: "Needs attention" }]} />
        <Select aria-label="Filter by next due" value={dueFilter} onChange={(e) => setDueFilter(e.target.value)} placeholder="Any next due" options={STATUS_BANDS.map((b) => ({ value: b.id, label: b.label.charAt(0).toUpperCase() + b.label.slice(1) }))} />
        {filtersActive && <Button size="sm" variant="outline" onClick={() => { setQuery(""); setUnitType(""); setResult(""); setDueFilter(""); }}>Clear</Button>}
      </div>
      <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", margin: "12px 0 6px" }}>
        {filtersActive ? `Showing ${sorted.length} of ${all.length}` : `${all.length} inspection${all.length === 1 ? "" : "s"}`}
      </div>

      <Table

        mobile="cards"
        columns={[
          { key: "inspected_at", label: "Inspected" },
          { key: "unit", label: "Unit", primary: true },
          { key: "kind", label: "Inspection" },
          { key: "unit_type", label: "Type" },
          { key: "result", label: "Result", sortable: false },
          { key: "flaggedCount", label: "Flagged", align: "right" },
          { key: "nextDue", label: "Next due" },
          { key: "who", label: "Inspector / mechanic" },
          { key: "form", label: "", sortable: false, align: "right" },
        ]}
        rows={rows}
        sortBy={sortBy}
        sortDir={sortDir}
        onSort={onSort}
      />
      {sorted.length === 0 && (
        <div style={{ padding: "26px 0", color: "var(--clg-text-muted)", fontSize: 13, textAlign: "center" }}>
          {all.length === 0 ? "No inspections have been completed in CLGOS yet." : "No inspections match these filters."}
        </div>
      )}
    </div>
  );
}
