import { useState } from "react";
import { ChevronDown, ChevronRight, Printer, Loader2 } from "lucide-react";
import { Badge } from "../../ds";
import { useUnitInspections } from "../../hooks/useUnitInspections";
import MidTripFormView from "../shared/MidTripFormView";
import { printMidTripForm } from "../../lib/midTripFormHtml";
import UnitAnnualReports from "./UnitAnnualReports";
import { ALL_CHECK_ITEMS } from "../../lib/tractorInspectionItems";

// One filed assignment / return inspection: what was flagged, and the free-text findings.
function TractorInspectionRow({ insp }) {
  const [expanded, setExpanded] = useState(false);
  const flagged = ALL_CHECK_ITEMS.filter((item) => insp[item.key] === false).map((item) => item.label);
  if (insp.fire_ext_present === false) flagged.push("Fire extinguisher missing");
  else if (insp.fire_ext_secured === false) flagged.push("Fire extinguisher not secured");
  const text = [["Cab", insp.cab_notes], ["Exterior", insp.exterior_notes], ["Damage", insp.damage_defects_notes]].filter(([, v]) => v && v.trim());
  return (
    <div style={{ borderBottom: "1px solid var(--clg-border-subtle)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", cursor: "pointer" }} onClick={() => setExpanded((e) => !e)}>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span style={{ fontWeight: 600, fontSize: 13 }}>{insp.inspected_at}</span>
        <Badge tone="neutral">{insp.inspection_type === "return" ? "Check in" : "Check out"}</Badge>
        {flagged.length > 0
          ? <span style={{ fontSize: 11.5, color: "var(--clg-scarlet)" }}>{flagged.length} flagged</span>
          : <span style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>All OK</span>}
        <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--clg-text-muted)" }}>{[insp.driver_name, insp.filed_by].filter(Boolean).join(" · ")}</span>
      </div>
      {expanded && (
        <div style={{ padding: "0 0 14px 24px", fontSize: 12.5, color: "var(--clg-text-body)", display: "flex", flexDirection: "column", gap: 4 }}>
          {flagged.length > 0 && <div><strong>Not OK:</strong> {flagged.join(", ")}</div>}
          {text.map(([k, v]) => <div key={k}><strong>{k}:</strong> {v}</div>)}
          <div style={{ color: "var(--clg-text-muted)" }}>
            {[insp.odometer != null && `Odometer ${Number(insp.odometer).toLocaleString()}`, insp.fuel_level && `Fuel ${insp.fuel_level}`,
              insp.kill_switch_location && `Kill switch: ${insp.kill_switch_location}`, insp.mattress_condition && `Mattress: ${insp.mattress_condition}`]
              .filter(Boolean).join(" · ")}
          </div>
        </div>
      )}
    </div>
  );
}

function InspectionRow({ insp, unitNumber }) {
  const [expanded, setExpanded] = useState(false);
  const failedCount = (insp.checklist ?? []).filter((i) => i.status && i.status !== "ok").length;

  return (
    <div style={{ borderBottom: "1px solid var(--clg-border-subtle)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", cursor: "pointer" }} onClick={() => setExpanded((e) => !e)}>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span style={{ fontWeight: 600, fontSize: 13 }}>{insp.inspected_at}</span>
        <Badge tone="neutral">{insp.inspection_kind}</Badge>
        {insp.overall_result && <Badge tone={insp.overall_result === "Pass" ? "brand" : "critical"}>{insp.overall_result}</Badge>}
        {failedCount > 0 && <span style={{ fontSize: 11.5, color: "var(--clg-scarlet)" }}>{failedCount} flagged</span>}
        <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--clg-text-muted)" }}>{insp.mechanic_name}</span>
        <button
          type="button" title="Print"
          onClick={(e) => { e.stopPropagation(); printMidTripForm(insp, unitNumber); }}
          style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", display: "flex" }}
        >
          <Printer size={15} />
        </button>
      </div>
      {expanded && (
        <div style={{ padding: "0 0 16px 24px" }}>
          <MidTripFormView inspection={insp} unitNumber={unitNumber} height={680} />
        </div>
      )}
    </div>
  );
}

export default function UnitInspectionsPanel({ unitId, unitNumber }) {
  const { inspections, tractorInspections, loading, error } = useUnitInspections(unitId);

  if (loading) return <div style={{ padding: "12px 0", color: "var(--clg-text-muted)" }}><Loader2 size={16} className="spin" /></div>;
  if (error) return <div style={{ padding: "12px 0", color: "var(--clg-scarlet)", fontSize: 13 }}>{error}</div>;

  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", margin: "4px 0 2px" }}>Truck check-in / check-out inspections</div>
      {tractorInspections.length === 0
        ? <div style={{ padding: "10px 0", color: "var(--clg-text-muted)", fontSize: 13 }}>None filed yet. Use "Truck check out" / "Truck check in" at the top of this page.</div>
        : tractorInspections.map((insp) => <TractorInspectionRow key={insp.id} insp={insp} />)}
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", margin: "16px 0 2px" }}>Annual inspections</div>
      <UnitAnnualReports unitId={unitId} unitNumber={unitNumber} emptyText="No annual inspections filed in CLGOS for this unit." />
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", margin: "16px 0 2px" }}>Mid-trip inspections</div>
      {inspections.length === 0
        ? <div style={{ padding: "10px 0", color: "var(--clg-text-muted)", fontSize: 13 }}>No mid-trip inspections on record for this unit.</div>
        : inspections.map((insp) => <InspectionRow key={insp.id} insp={insp} unitNumber={unitNumber} />)}
    </div>
  );
}
