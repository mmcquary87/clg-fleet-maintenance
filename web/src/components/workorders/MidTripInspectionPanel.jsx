import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge, Button } from "../../ds";
import { supabase } from "../../lib/supabaseClient";
import MidTripFormView from "../shared/MidTripFormView";

// On a mid-trip inspection fee work order: the completed inspection form it was raised for
// (work_orders.mid_trip_inspection_id), shown as the full branded form with Print / Save as PDF.
export default function MidTripInspectionPanel({ inspectionId, unitNumber }) {
  const [insp, setInsp] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase.from("mid_trip_inspections").select("*").eq("id", inspectionId).single();
      if (cancelled) return;
      if (err) setError(err.message); else setInsp(data);
    })();
    return () => { cancelled = true; };
  }, [inspectionId]);

  const flagged = (insp?.checklist ?? []).filter((c) => c.status && c.status !== "ok").length;
  const passedLater = insp?.reinspected_and_passed === true;
  const failed = insp && !passedLater && (insp.overall_result === "Fail" || flagged > 0);

  return (
    <div style={{ borderTop: "1px solid var(--clg-border-subtle)", paddingTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)" }}>
            Mid-trip inspection form
          </div>
          {insp && <Badge tone={failed ? "critical" : "brand"}>{failed ? "Failed" : "Passed"}</Badge>}
          {insp && <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>Filed {insp.inspected_at}{insp.mechanic_name ? ` by ${insp.mechanic_name}` : ""}</span>}
        </div>
        {insp && <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>{open ? "Hide form" : "Show form"}</Button>}
      </div>
      {!insp && !error && <div style={{ color: "var(--clg-text-muted)" }}><Loader2 size={15} className="spin" /></div>}
      {error && <div style={{ fontSize: 12.5, color: "var(--clg-scarlet)" }}>Couldn't load the inspection form: {error}</div>}
      {insp && open && <MidTripFormView inspection={insp} unitNumber={unitNumber} height={640} />}
    </div>
  );
}
