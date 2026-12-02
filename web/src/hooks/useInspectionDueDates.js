import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Per-unit schedule inputs for "next due": the unit's own last-done dates / mid-trip interval and the
// due dates Alvys carries (unit_maintenance_due). Returned as maps keyed by unit id.
export function useInspectionDueDates() {
  const [state, setState] = useState({ units: new Map(), alvys: new Map(), loading: true });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const units = new Map();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("units")
          .select("id, is_active, last_annual_inspection_date, last_midtrip_date, midtrip_interval_days")
          .order("id").range(from, from + 999);
        if (error || !data) break;
        data.forEach((u) => units.set(u.id, u));
        if (data.length < 1000) break;
      }
      const alvys = new Map(); // `${kind}:${unit_id}` -> due_date (latest)
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("unit_maintenance_due")
          .select("unit_id, kind, due_date, basis")
          .in("kind", ["midtrip", "dot_inspection"])
          .in("basis", ["alvys_field", "alvys_certificate"])
          .order("id").range(from, from + 999);
        if (error || !data) break;
        data.forEach((r) => {
          if (!r.due_date) return;
          const k = `${r.kind === "dot_inspection" ? "annual" : "midtrip"}:${r.unit_id}`;
          if (!alvys.has(k) || r.due_date > alvys.get(k)) alvys.set(k, r.due_date);
        });
        if (data.length < 1000) break;
      }
      if (!cancelled) setState({ units, alvys, loading: false });
    })();
    return () => { cancelled = true; };
  }, []);

  return state;
}
