import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Filed annual inspections for one unit, newest first (each opens as the full Annual Vehicle
// Inspection Report).
export function useUnitAnnualInspections(unitId) {
  const [inspections, setInspections] = useState([]);
  const [loading, setLoading] = useState(!!unitId);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!unitId) return undefined;
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase
        .from("annual_inspections")
        .select("*")
        .eq("unit_id", unitId)
        .eq("status", "filed")
        .order("inspected_at", { ascending: false });
      if (cancelled) return;
      if (err) setError(err.message); else setInspections(data ?? []);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [unitId]);

  return { inspections, loading, error };
}
