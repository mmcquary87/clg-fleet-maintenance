import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge, Button } from "../../ds";
import { supabase } from "../../lib/supabaseClient";
import AnnualReportView from "../shared/AnnualReportView";
import { reportItemsOutstanding } from "../../lib/annualReportItems";

// On an annual inspection work order (the fee or a repair it raised): the completed Annual Vehicle
// Inspection Report it came from (work_orders.annual_inspection_id).
export default function AnnualInspectionPanel({ inspectionId, unitNumber }) {
  const [insp, setInsp] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase.from("annual_inspections").select("*").eq("id", inspectionId).single();
      if (cancelled) return;
      if (err) setError(err.message); else setInsp(data);
    })();
    return () => { cancelled = true; };
  }, [inspectionId]);

  const v2 = insp && (insp.report_version ?? 1) >= 2;
  const notCertified = v2 && (reportItemsOutstanding(insp.report_results).length > 0 || !insp.certification_statement_accepted);

  return (
    <div style={{ borderTop: "1px solid var(--clg-border-subtle)", paddingTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)" }}>
            Annual inspection report
          </div>
          {insp && <Badge tone={!v2 ? "neutral" : notCertified ? "critical" : "brand"}>{!v2 ? "Summary checklist" : notCertified ? "Not certified" : "Certified passed"}</Badge>}
          {insp && <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>Inspected {insp.inspected_at}{insp.inspector_name ? ` by ${insp.inspector_name}` : ""}</span>}
        </div>
        {insp && <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>{open ? "Hide report" : "Show report"}</Button>}
      </div>
      {!insp && !error && <div style={{ color: "var(--clg-text-muted)" }}><Loader2 size={15} className="spin" /></div>}
      {error && <div style={{ fontSize: 12.5, color: "var(--clg-scarlet)" }}>Couldn't load the annual inspection report: {error}</div>}
      {insp && open && <AnnualReportView inspection={insp} unitNumber={unitNumber} height={700} />}
    </div>
  );
}
