import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { reportItemsNeedingRepair, reportItemsOutstanding } from "../lib/annualReportItems";

// Every annual inspection filed in CLGOS, newest first. result: "passed" (certified, nothing
// needed repair), "repaired" (certified after repairs), "failed" (not certified: repairs still
// outstanding). Inspections filed on the earlier 12-item summary checklist are classified from
// that summary and marked `summary: true`.
const PAGE_SIZE = 1000;

export function annualInspectionResult(insp) {
  if ((insp.report_version ?? 1) < 2) {
    const bad = Object.values(insp.item_results ?? {}).filter((v) => v === false).length;
    return { result: bad > 0 ? "failed" : "passed", flaggedCount: bad, summary: true };
  }
  const needing = reportItemsNeedingRepair(insp.report_results).length;
  const outstanding = reportItemsOutstanding(insp.report_results).length;
  if (outstanding > 0 || !insp.certification_statement_accepted) return { result: "failed", flaggedCount: needing, summary: false };
  return { result: needing > 0 ? "repaired" : "passed", flaggedCount: needing, summary: false };
}

export function useFiledAnnualInspections() {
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
          .from("annual_inspections")
          .select("*, unit:units(id, number, type)")
          .eq("status", "filed")
          .order("inspected_at", { ascending: false })
          .order("id")
          .range(from, from + PAGE_SIZE - 1);
        if (err) throw err;
        rows.push(...(data ?? []));
        if (!data || data.length < PAGE_SIZE) break;
      }
      setInspections(rows.map((r) => ({ ...r, ...annualInspectionResult(r) })));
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
