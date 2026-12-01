import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge, Button } from "../../ds";
import AnnualReportView from "../shared/AnnualReportView";
import { useUnitAnnualInspections } from "../../hooks/useUnitAnnualInspections";
import { reportItemsOutstanding, reportItemsNeedingRepair } from "../../lib/annualReportItems";

function fmtDate(d) {
  return d ? new Date(d + "T00:00:00").toLocaleDateString() : "—";
}

function statusOf(insp) {
  if ((insp.report_version ?? 1) < 2) return { tone: "neutral", label: "Summary checklist" };
  if (reportItemsOutstanding(insp.report_results).length > 0) return { tone: "critical", label: "Not certified — repairs outstanding" };
  return insp.certification_statement_accepted ? { tone: "brand", label: "Certified passed" } : { tone: "critical", label: "Not certified" };
}

// A unit's filed annual inspections, each opening as the full CLG Annual Vehicle Inspection Report
// (49 CFR Part 396) with Print / Save as PDF.
export default function UnitAnnualReports({ unitId, unitNumber, emptyText = "No annual inspections filed in CLGOS for this unit." }) {
  const { inspections, loading, error } = useUnitAnnualInspections(unitId);
  const [openId, setOpenId] = useState(null);

  if (loading) return <div style={{ padding: "10px 0", color: "var(--clg-text-muted)" }}><Loader2 size={15} className="spin" /></div>;
  if (error) return <div style={{ padding: "10px 0", color: "var(--clg-scarlet)", fontSize: 13 }}>{error}</div>;
  if (inspections.length === 0) return <div style={{ padding: "10px 0", color: "var(--clg-text-muted)", fontSize: 13 }}>{emptyText}</div>;

  return (
    <div>
      {inspections.map((insp) => {
        const st = statusOf(insp);
        const repairs = (insp.report_version ?? 1) >= 2 ? reportItemsNeedingRepair(insp.report_results).length : 0;
        return (
          <div key={insp.id} style={{ borderBottom: "1px solid var(--clg-border-subtle)", padding: "8px 0" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{fmtDate(insp.inspected_at)}</span>
              <Badge tone={st.tone}>{st.label}</Badge>
              {repairs > 0 && <span style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>{repairs} line{repairs === 1 ? "" : "s"} needed repair</span>}
              <span style={{ marginLeft: "auto", fontSize: 11.5, color: "var(--clg-text-muted)" }}>{insp.inspector_name}</span>
              <Button size="sm" variant="outline" onClick={() => setOpenId(openId === insp.id ? null : insp.id)}>
                {openId === insp.id ? "Hide report" : "View report"}
              </Button>
            </div>
            {openId === insp.id && (
              <div style={{ marginTop: 10 }}>
                <AnnualReportView inspection={insp} unitNumber={unitNumber} height={820} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
