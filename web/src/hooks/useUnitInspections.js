import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Filed inspections for one unit: mid-trip inspections and the assigned tractor inspections (on assignment / on return).
export function useUnitInspections(unitId) {
  const [inspections, setInspections] = useState([]);
  const [tractorInspections, setTractorInspections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!unitId) return;
    setLoading(true);
    setError(null);
    const [mid, tractor] = await Promise.all([
      supabase.from("mid_trip_inspections").select("*").eq("unit_id", unitId).eq("status", "filed").order("inspected_at", { ascending: false }),
      supabase.from("tractor_inspections").select("*").eq("unit_id", unitId).eq("status", "filed").order("inspected_at", { ascending: false }).limit(50),
    ]);
    const err = mid.error || tractor.error;
    if (err) setError(err.message);
    else {
      setInspections((mid.data ?? []).map((row) => ({ ...row, inspection_kind: "Mid-trip" })));
      setTractorInspections(tractor.data ?? []);
    }
    setLoading(false);
  }, [unitId]);

  useEffect(() => {
    load();
  }, [load]);

  return { inspections, tractorInspections, loading, error, reload: load };
}
