import { useMemo, useState } from "react";
import { ChevronLeft, Download, Loader2 } from "lucide-react";
import { Alert, Button, Card, Eyebrow, Input, Select, StatBlock, StatusPill, Table } from "../../ds";
import DateRangeFilter from "../DateRangeFilter";
import MidTripFormView from "../shared/MidTripFormView";
import { useFiledMidTripInspections } from "../../hooks/useFiledMidTripInspections";
import { downloadCsv } from "../../lib/exportCsv";
import { useInspectionDueDates } from "../../hooks/useInspectionDueDates";
import { unitNextDue, daysUntil, latestIds, statusBand, bandCounts } from "../../lib/inspectionDue";
import StatusBandChips from "./StatusBandChips";
import NextDueCell from "./NextDueCell";

const PANEL_STYLE = { background: "var(--clg-surface-card)", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: 16 };
const RESULT_LABEL = { passed: "Passed", failed: "Failed", repaired: "Passed after repair" };
const RESULT_TONE = { passed: "green", failed: "red", repaired: "yellow" };

function fmtDate(d) {
  return d ? new Date(d + "T00:00:00").toLocaleDateString() : "—";
}

// Mid-trip inspections completed in CLGOS (filed through the inspection form). Click one to
// see the completed, CLG-branded form and print / save it as a PDF.
export default function MidTripInspectionsView() {
  const { inspections: filed, loading, error } = useFiledMidTripInspections();
  const sched = useInspectionDueDates();
  // Next due: only a unit's latest mid-trip carries it.
  const inspections = useMemo(() => {
    const latest = latestIds(filed.map((i) => ({ kind: "midtrip", id: i.id, unitId: i.unit_id, inspected_at: i.inspected_at })));
    return filed.map((i) => {
      if (!latest.has(`midtrip:${i.id}`)) return { ...i, nextDue: null, nextDueDays: null };
      const nextDue = unitNextDue("midtrip", sched.units.get(i.unit_id), sched.alvys.get(`midtrip:${i.unit_id}`), i.inspected_at);
      return { ...i, nextDue, nextDueDays: daysUntil(nextDue) };
    });
  }, [filed, sched.units, sched.alvys]);
  const [range, setRange] = useState(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [result, setResult] = useState("");
  const [bandFilter, setBandFilter] = useState(null);
  const [sortBy, setSortBy] = useState("inspected_at");
  const [sortDir, setSortDir] = useState("desc");
  const [openId, setOpenId] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inspections.filter((i) =>
      (!range?.start || i.inspected_at >= range.start) &&
      (!range?.end || i.inspected_at <= range.end) &&
      (!type || i.unit_type === type) &&
      (!result || i.result === result) &&
      (!bandFilter || statusBand(i.nextDueDays) === bandFilter) &&
      (!q || [i.unit?.number, i.mechanic_name, i.filed_by, i.driver_name].some((v) => (v ?? "").toLowerCase().includes(q))));
  }, [inspections, range, query, type, result, bandFilter]);

  const sorted = useMemo(() => {
    const val = (i) => (sortBy === "unit" ? i.unit?.number : sortBy === "unit_type" ? i.unit_type : sortBy === "mechanic" ? i.mechanic_name : sortBy === "nextDue" ? i.nextDue : i[sortBy]);
    return [...filtered].sort((a, b) => {
      const av = val(a), bv = val(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp = typeof av === "string" ? av.localeCompare(bv, undefined, { numeric: true }) : av - bv;
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sortBy, sortDir]);

  const onSort = (key) => {
    if (key === sortBy) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(key); setSortDir(key === "inspected_at" || key === "flaggedCount" ? "desc" : "asc"); }
  };

  const open = openId ? inspections.find((i) => i.id === openId) : null;
  if (open) {
    return (
      <div style={{ fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", padding: "24px 28px", maxWidth: 940, margin: "0 auto" }}>
        <button onClick={() => setOpenId(null)} style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", marginBottom: 14, fontSize: 13, padding: 0 }}>
          <ChevronLeft size={16} /> Back to mid-trip inspections
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
          <h2 style={{ fontSize: 22 }}>Unit {open.unit?.number ?? "—"}</h2>
          <StatusPill tone={RESULT_TONE[open.result]}>{RESULT_LABEL[open.result]}</StatusPill>
          <span style={{ fontSize: 13, color: "var(--clg-text-muted)" }}>Inspected {fmtDate(open.inspected_at)}{open.mechanic_name ? ` · ${open.mechanic_name}` : ""}</span>
          {open.nextDue && (
            <span style={{ fontSize: 13, color: "var(--clg-text-muted)", display: "inline-flex", alignItems: "center", gap: 6 }}>
              Next due {fmtDate(open.nextDue)} <NextDueCell.Pill days={open.nextDueDays} />
            </span>
          )}
        </div>
        <MidTripFormView inspection={open} unitNumber={open.unit?.number} height={820} />
      </div>
    );
  }

  const count = (r) => inspections.filter((i) => i.result === r).length;
  // Units whose latest mid-trip is in service, counted by how soon the next one is due.
  const inServiceDue = inspections.filter((i) => i.nextDueDays != null && sched.units.get(i.unit_id)?.is_active !== false);
  const bandTotals = bandCounts(inServiceDue.map((i) => i.nextDueDays));
  const filtersActive = !!(range || query || type || result || bandFilter);

  const rows = sorted.map((i) => ({
    inspected_at: fmtDate(i.inspected_at),
    unit: <strong>{i.unit?.number ?? "—"}</strong>,
    unit_type: i.unit_type ?? "—",
    result: <StatusPill tone={RESULT_TONE[i.result]}>{RESULT_LABEL[i.result]}</StatusPill>,
    flaggedCount: i.flaggedCount > 0 ? i.flaggedCount : <span style={{ color: "var(--clg-text-muted)" }}>0</span>,
    nextDue: <NextDueCell date={i.nextDue} days={i.nextDueDays} />,
    mechanic: i.mechanic_name ?? "—",
    filed_by: i.filed_by ?? "—",
    form: <Button size="sm" variant="outline" onClick={() => setOpenId(i.id)}>View form</Button>,
  }));

  const exportCsv = () => downloadCsv(`mid-trip-inspections-${new Date().toISOString().slice(0, 10)}.csv`, sorted, [
    { label: "Inspected", value: (i) => i.inspected_at },
    { label: "Unit", value: (i) => i.unit?.number },
    { label: "Type", value: (i) => i.unit_type },
    { label: "Result", value: (i) => RESULT_LABEL[i.result] },
    { label: "Flagged items", value: (i) => i.flaggedCount },
    { label: "Re-inspection date", value: (i) => i.reinspection_date },
    { label: "Next due", value: (i) => i.nextDue ?? "" },
    { label: "Mechanic", value: (i) => i.mechanic_name },
    { label: "Filed by", value: (i) => i.filed_by },
    { label: "Filed at", value: (i) => i.filed_at },
  ]);

  return (
    <div style={{ fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", padding: "24px 28px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <Eyebrow>Fleet</Eyebrow>
          <h2 style={{ fontSize: 24, marginTop: 4 }}>
            {loading ? "Mid-trip inspections" : `${inspections.length} completed mid-trip inspection${inspections.length === 1 ? "" : "s"}`}
          </h2>
          <div style={{ fontSize: 13, color: "var(--clg-text-muted)", marginTop: 4, maxWidth: 620 }}>
            Inspections completed in CLGOS. Open one to see the full filed form, or print / save it as a PDF.
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={sorted.length === 0} iconLeft={<Download size={14} />}>Export CSV</Button>
      </div>

      {error && <Alert tone="critical" title="Couldn't load mid-trip inspections" style={{ marginTop: 16 }}>{error}</Alert>}

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "50px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
          <Loader2 size={16} className="spin" /> Loading inspections…
        </div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginTop: 18 }}>
            <div style={PANEL_STYLE}><StatBlock align="left" value={inspections.length} label="Completed" /></div>
            <div style={PANEL_STYLE}><StatBlock align="left" value={count("passed")} label="Passed" /></div>
            <div style={PANEL_STYLE}><StatBlock align="left" value={count("repaired")} label="Passed after repair" /></div>
            <div style={{ ...PANEL_STYLE, borderTop: count("failed") > 0 ? "3px solid var(--clg-scarlet)" : undefined }}>
              <StatBlock align="left" value={count("failed")} label="Failed, not re-checked" />
            </div>
          </div>

          <Card padding={14} style={{ marginTop: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
              <StatusBandChips counts={bandTotals} active={bandFilter} onToggle={(id) => setBandFilter((b) => (b === id ? null : id))} />
              <div style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>
                <span style={{ textTransform: "uppercase", letterSpacing: "0.08em", fontSize: 10.5, marginRight: 6 }}>As of</span>
                <strong style={{ color: "var(--clg-text-body)" }}>{new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}</strong>
              </div>
              <div style={{ marginLeft: "auto", fontSize: 12.5, color: "var(--clg-text-muted)" }}>{inServiceDue.length} in-service units tracked</div>
            </div>
          </Card>

          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 18 }}>
            <DateRangeFilter onChange={setRange} defaultPresetId="all" />
          </div>
          <div className="clg-stack-phone" style={{ display: "grid", gridTemplateColumns: "minmax(200px, 1.4fr) 200px 210px auto", gap: 12, alignItems: "center", marginTop: 12 }}>
            <Input type="search" aria-label="Search inspections" placeholder="Search unit, mechanic, driver…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <Select aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)} placeholder="Trucks & trailers" options={[{ value: "Truck", label: "Trucks" }, { value: "Trailer", label: "Trailers" }]} />
            <Select aria-label="Filter by result" value={result} onChange={(e) => setResult(e.target.value)} placeholder="All results" options={[{ value: "passed", label: "Passed" }, { value: "repaired", label: "Passed after repair" }, { value: "failed", label: "Failed, not re-checked" }]} />
            {filtersActive && <Button size="sm" variant="outline" onClick={() => { setQuery(""); setType(""); setResult(""); setBandFilter(null); }}>Clear</Button>}
          </div>
          <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", margin: "12px 0 6px" }}>
            {filtersActive ? `Showing ${sorted.length} of ${inspections.length}` : `${inspections.length} inspection${inspections.length === 1 ? "" : "s"}`}
          </div>

          <Table

            mobile="cards"
            columns={[
              { key: "inspected_at", label: "Inspected" },
              { key: "unit", label: "Unit", primary: true },
              { key: "unit_type", label: "Type" },
              { key: "result", label: "Result", sortable: false },
              { key: "flaggedCount", label: "Flagged", align: "right" },
              { key: "nextDue", label: "Next due" },
              { key: "mechanic", label: "Mechanic" },
              { key: "filed_by", label: "Filed by", sortable: false },
              { key: "form", label: "", sortable: false, align: "right" },
            ]}
            rows={rows}
            sortBy={sortBy}
            sortDir={sortDir}
            onSort={onSort}
          />
          {sorted.length === 0 && (
            <div style={{ padding: "26px 0", color: "var(--clg-text-muted)", fontSize: 13, textAlign: "center" }}>
              {inspections.length === 0 ? "No mid-trip inspections have been completed in CLGOS yet." : "No inspections match these filters."}
            </div>
          )}
        </>
      )}
    </div>
  );
}
