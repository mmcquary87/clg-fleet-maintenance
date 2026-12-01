import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Every mid-trip inspection that was completed (filed) in CLGOS, newest first. Drafts are
// not included, and neither are older mid-trip receipts / work orders that were never done
// through the inspection form (there is no form to show for those).
const PAGE_SIZE = 1000;

// "failed" = something flagged and not yet re-inspected and passed; "repaired" = flagged at
// filing but since re-inspected and passed; otherwise "passed".
export function inspectionResult(insp) {
  const flagged = (insp.checklist ?? []).filter((c) => c.status && c.status !== "ok").length;
  if (insp.reinspected_and_passed === true) return flagged > 0 ? "repaired" : "passed";
  return insp.overall_result === "Fail" || flagged > 0 ? "failed" : "passed";
}

export function useFiledMidTripInspections() {
  const [inspections, setInspections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error: err } = await supabase
          .from("mid_trip_inspections")
          .select("*, unit:units(id, number, type)")
          .eq("status", "filed")
          .order("inspected_at", { ascending: false })
          .order("id")
          .range(from, from + PAGE_SIZE - 1);
        if (err) throw err;
        rows.push(...(data ?? []));
        if (!data || data.length < PAGE_SIZE) break;
      }
      setInspections(rows.map((r) => ({
        ...r,
        flaggedCount: (r.checklist ?? []).filter((c) => c.status && c.status !== "ok").length,
        result: inspectionResult(r),
      })));
    } catch (err) {
      setError(err.message);
      setInspections([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return { inspections, loading, error, reload: load };
}
