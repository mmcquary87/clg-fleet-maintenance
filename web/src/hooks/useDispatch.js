import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Read-only data for the Dispatch section (see supabase/migrations/20261209*_dispatch_*.sql).
// Each view returns no rows for anyone who isn't a dispatcher / operations / admin, and a load
// failure is returned as `error`, never as "nothing to show".
function useView(view, build) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: err } = await build(supabase.from(view));
    if (err) { setError(err.message); setRows([]); } else { setError(null); setRows(data ?? []); }
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => { load(); }, [load]);
  return { rows, loading, error, reload: load };
}

export const useDispatchDrivers = () =>
  useView("dispatch_driver_capacity_v", (q) => q.select("*").order("rank_order", { ascending: true }));

export const useDispatchPressure = () =>
  useView("dispatch_market_pressure_v", (q) =>
    q.select("*").order("heat", { ascending: false }).order("day", { ascending: true }));

export const useDispatchHygiene = () =>
  useView("dispatch_board_hygiene_v", (q) =>
    q.select("*").order("sort_order", { ascending: true }).order("at_time", { ascending: true }));

export function useDispatchRules() {
  const base = useView("dispatch_rules", (q) =>
    q.select("*").order("sort_order", { ascending: true }));

  // Admin-only (enforced by RLS). Returns an error message or null.
  const saveRule = async (key, patch, updatedBy) => {
    const { error: err } = await supabase.from("dispatch_rules")
      .update({ ...patch, updated_at: new Date().toISOString(), updated_by: updatedBy ?? null }).eq("key", key);
    if (err) return err.message;
    await base.reload();
    return null;
  };

  return { ...base, saveRule };
}
