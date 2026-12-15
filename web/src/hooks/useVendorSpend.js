import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Vendors page: per-vendor spend for a date range, computed in the database (vendor_spend_summary) so it isn't capped by the
// API's 1,000-row limit. Spend = closed, non-voided work orders whose date_closed (the invoice date) falls in the range.
// byVendorId[null-key "none"] = work orders with no vendor on file.
export function useVendorSpend(range) {
  const [byVendorId, setByVendorId] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const pending = range === undefined; // date filter not ready yet
  const start = range?.start ?? null;
  const end = range?.end ?? null;
  const load = useCallback(async () => {
    if (pending) return;
    setLoading(true);
    const { data, error: err } = await supabase.rpc("vendor_spend_summary", { p_start: start, p_end: end });
    if (err) { setError(err.message); setByVendorId({}); setLoading(false); return; }
    setError(null);
    const m = {};
    for (const r of data ?? []) m[r.vendor_id ?? "none"] = { jobs: r.jobs, spend: Number(r.spend) || 0, lastClosed: r.last_closed, openJobs: r.open_jobs };
    setByVendorId(m);
    setLoading(false);
  }, [pending, start, end]);

  useEffect(() => { load(); }, [load]);
  return { byVendorId, loading, error, reload: load };
}

// Duplicate-vendor suggestions (same name once case, punctuation and words like Inc / LLC / Services / Truck / Tire are ignored).
export function useVendorDuplicates() {
  const [groups, setGroups] = useState([]);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc("vendor_duplicate_groups");
    setGroups(data ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const merge = async (keepId, mergeIds) => {
    const { data, error } = await supabase.rpc("vendor_merge", { p_keep: keepId, p_merge: mergeIds });
    if (error) return { error: error.message };
    await load();
    return { result: data };
  };
  return { groups, merge, reload: load };
}
