import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { Alert, Button, Card, EmptyState, FilterChip, Page, PageHeader, StatusPill } from "../../ds";
import { useEmptyMileAudit } from "../../hooks/useEmptyMileAudit";
import { downloadCsv } from "../../lib/exportCsv";

// Payroll > Empty-mile audit. Alvys empty miles (what drivers are paid on) against what each truck actually drove (Samsara), per week.
// Read-only: nothing here changes pay in Alvys. Payroll marks each line and leaves a note; the CSV is for the payroll file.
const REASON = {
  driven_more_than_paid: "Drove more than Alvys pays for",
  paid_more_than_driven: "Paid for more than was driven",
  missing_miles: "Alvys trip missing miles",
  no_samsara: "No Samsara data for this truck",
  samsara_low: "Samsara reads far below Alvys",
  shared_truck: "More than one driver",
  trailer_method: "No ELD: checked by the trailer's GPS (loaded miles only)",
  empty_unverifiable: "Empty / bobtail miles can't be verified",
  trailer_miles_high: "Trailer moved far more than Alvys loaded miles",
  trailer_miles_low: "Trailer moved far less than Alvys loaded miles",
  trailer_no_gps: "A trailer on this truck had no GPS",
};
const STATUS_LABEL = { open: "To review", reviewed: "Reviewed", adjusted: "Adjusted", no_issue: "No issue" };
const STATUS_TONE = { open: "pending", reviewed: "neutral", adjusted: "yellow", no_issue: "green" };
const n0 = (v) => (v === null || v === undefined ? "—" : Math.round(Number(v)).toLocaleString("en-US"));
const weekLabel = (iso) => { const d = new Date(iso + "T12:00:00"); const e = new Date(d); e.setDate(e.getDate() + 6); const f = (x) => x.toLocaleDateString("en-US", { month: "short", day: "numeric" }); return `${f(d)} – ${f(e)}`; };
const small = { fontSize: 12, color: "var(--clg-text-muted)" };
const th = { textAlign: "right", padding: "8px 10px", fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", borderBottom: "2px solid var(--clg-border-default)", whiteSpace: "nowrap" };
const td = { textAlign: "right", padding: "9px 10px", borderBottom: "1px solid var(--clg-border-subtle)", fontVariantNumeric: "tabular-nums" };

function Line({ l, onReview }) {
  const [note, setNote] = useState(l.note ?? "");
  const [msg, setMsg] = useState(null);
  const set = async (status) => setMsg(await onReview(l.id, status, note));
  const cannot = l.reasons.includes("no_samsara") || l.reasons.includes("samsara_low");
  return (
    <Card data-testid="audit-line" style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 16, color: "var(--clg-navy)" }}>Truck {l.unit_number}</div>
        <div style={{ fontSize: 13.5 }}>{l.driver_names || "no driver on the trips"}</div>
        <StatusPill tone={STATUS_TONE[l.status]}>{STATUS_LABEL[l.status]}</StatusPill>
        {l.reviewed_by && <span style={small}>by {l.reviewed_by}</span>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, margin: "10px 0" }}>
        {(l.method === "trailer_gps"
          ? [["Trips", l.trips], ["Alvys total", n0(l.total_alvys)], ["Alvys loaded", n0(l.alvys_loaded)], ["Alvys empty (paid)", n0(l.alvys_empty)], ["Trailer GPS, loaded legs", n0(l.trailer_miles)], ["Trailer / loaded", l.trailer_alvys_loaded > 0 ? (l.trailer_miles / l.trailer_alvys_loaded).toFixed(2) : "—"], ["Drops / hooks", l.drop_hooks]]
          : [["Trips", l.trips], ["Alvys total", n0(l.total_alvys)], ["Alvys loaded", n0(l.alvys_loaded)], ["Alvys empty (paid)", n0(l.alvys_empty)], ["Samsara drove", n0(l.samsara_miles)],
            ["Over/under fleet norm", cannot ? "can't verify" : (l.excess_vs_norm > 0 ? "+" : "") + n0(l.excess_vs_norm)], ["Drops / hooks", l.drop_hooks]]).map(([k, v]) => (
          <div key={k}><div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>{k}</div><div style={{ fontSize: 17, fontWeight: 700, color: "var(--clg-navy)" }}>{v}</div></div>
        ))}
      </div>
      {l.reasons.length > 0 && <div style={{ ...small, marginBottom: 8 }}>{l.reasons.map((r) => REASON[r] ?? r).join(" · ")}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input aria-label={`Note for truck ${l.unit_number}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (what you found, what you changed)" style={{ flex: "1 1 240px", font: "inherit", fontSize: 13.5, padding: "8px 10px", border: "1px solid var(--clg-border-default)", borderRadius: 6 }} />
        <Button size="sm" variant="secondary" onClick={() => set("reviewed")}>Reviewed</Button>
        <Button size="sm" variant="outline" onClick={() => set("adjusted")}>Adjusted pay</Button>
        <Button size="sm" variant="outline" onClick={() => set("no_issue")}>No issue</Button>
        {l.status !== "open" && <Button size="sm" variant="outline" onClick={() => set("open")}>Reopen</Button>}
        {msg && <span style={small}>{msg}</span>}
      </div>
    </Card>
  );
}

export default function EmptyMileAuditView() {
  const { weeks, week, lines, loading, error, running, selectWeek, review, run } = useEmptyMileAudit();
  const [view, setView] = useState("flagged");
  const [note, setNote] = useState(null);
  const flagged = lines.filter((l) => l.flag);
  const shown = view === "flagged" ? flagged : lines;
  const totals = lines.reduce((a, l) => ({ paid: a.paid + Number(l.alvys_empty || 0), loaded: a.loaded + Number(l.alvys_loaded || 0), sam: a.sam + Number(l.samsara_miles || 0) }), { paid: 0, loaded: 0, sam: 0 });
  const open = flagged.filter((l) => l.status === "open").length;
  const csv = () => downloadCsv(`empty-mile-audit-${week}.csv`, lines, [
    { label: "Week start", value: () => week }, { label: "Truck", value: (l) => l.unit_number }, { label: "Driver(s)", value: (l) => l.driver_names }, { label: "Trips", value: (l) => l.trips },
    { label: "Alvys total miles", value: (l) => l.total_alvys }, { label: "Alvys loaded miles", value: (l) => l.alvys_loaded }, { label: "Alvys empty miles (paid)", value: (l) => l.alvys_empty }, { label: "Samsara miles", value: (l) => l.samsara_miles },
    { label: "Over/under fleet norm (miles)", value: (l) => l.excess_vs_norm }, { label: "Method", value: (l) => (l.method === "trailer_gps" ? "Trailer GPS (no ELD)" : l.method === "samsara_truck" ? "Samsara truck" : "None") }, { label: "Trailer GPS miles (loaded legs)", value: (l) => l.trailer_miles }, { label: "Drops/hooks", value: (l) => l.drop_hooks }, { label: "Flagged", value: (l) => (l.flag ? "yes" : "no") },
    { label: "Why", value: (l) => l.reasons.map((r) => REASON[r] ?? r).join("; ") }, { label: "Status", value: (l) => STATUS_LABEL[l.status] }, { label: "Reviewed by", value: (l) => l.reviewed_by }, { label: "Note", value: (l) => l.note },
  ]);
  return (
    <Page maxWidth={1100}>
      <PageHeader
        eyebrow="Payroll"
        title="Empty-mile audit"
        lede="What Alvys pays as empty miles against what each CLG truck actually drove in Samsara, week by week (Monday to Sunday, Eastern). Read-only: nothing here changes pay. Built every Monday at 7 AM for the week just ended."
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" variant="outline" disabled={!lines.length} onClick={csv}><Download size={14} /> Download CSV</Button>
            <Button size="sm" variant="secondary" disabled={running} onClick={async () => setNote(await run(week) || "Rebuilt from Alvys and Samsara")}><RefreshCw size={14} /> {running ? "Building… about a minute" : "Rebuild this week"}</Button>
          </div>
        }
      />
      {note && <div style={{ ...small, marginBottom: 8 }}>{note}</div>}
      {error && <Alert tone="critical" style={{ marginBottom: 10 }}>{error}</Alert>}
      {loading ? <div style={small}>Loading…</div> : weeks.length === 0 ? (
        <EmptyState>No week has been built yet. It builds automatically Monday at 7 AM.</EmptyState>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }} role="group" aria-label="Week">
            {weeks.slice(0, 8).map((w) => <FilterChip key={w} active={w === week} onClick={() => selectWeek(w)}>{weekLabel(w)}</FilterChip>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10, marginBottom: 14 }}>
            {[["Trucks", lines.length, "CLG trucks with trips"], ["Flagged", flagged.length, `${open} still to review`], ["Alvys total miles", n0(totals.paid + totals.loaded), `loaded ${n0(totals.loaded)} + empty ${n0(totals.paid)}`], ["Samsara miles", n0(totals.sam), "trucks with an ELD"]].map(([k, v, note]) => (
              <div key={k} style={{ border: "1px solid var(--clg-border, #E1E5EC)", borderRadius: 10, padding: "10px 14px", background: "#fff" }}>
                <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 26, color: "var(--clg-navy)" }}>{v}</div>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginTop: 4 }}>{k}</div>
                <div style={{ ...small, marginTop: 4 }}>{note}</div>
              </div>
            ))}
          </div>
          <div style={{ ...small, marginBottom: 10, maxWidth: 760 }}>
            Routed Alvys miles run below real driving on every truck, so lines are compared with the fleet norm (this week Samsara ran {lines[0]?.norm_factor ? Math.round((lines[0].norm_factor - 1) * 100) : "—"}% above Alvys). A line is flagged when a truck is at least 75 miles and 10% away from that norm, or has a trip with no miles. Trucks with no ELD (Penske subs) are checked by the trailer they haul: the trailer's GPS miles on each loaded leg against Alvys loaded miles (their empty/bobtail miles can't be seen). Those limits are starting values, not confirmed; change them in Dispatch → Rules.
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }} role="group" aria-label="Show">
            <FilterChip active={view === "flagged"} onClick={() => setView("flagged")}>Flagged ({flagged.length})</FilterChip>
            <FilterChip active={view === "all"} onClick={() => setView("all")}>All trucks ({lines.length})</FilterChip>
          </div>
          {shown.length === 0 ? <EmptyState>{view === "flagged" ? "No flagged trucks this week." : "No trucks."}</EmptyState> : shown.map((l) => <Line key={l.id + l.status} l={l} onReview={review} />)}
        </>
      )}
    </Page>
  );
}
