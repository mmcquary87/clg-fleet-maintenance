import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Payroll > Empty-mile audit: one line per CLG truck per week (Tue-Mon payroll week, Eastern). Read-only comparison of Alvys empty miles with
// Samsara actual miles; payroll marks each line reviewed / adjusted / no issue. Nothing here changes pay.
export function useEmptyMileAudit() {
  const [weeks, setWeeks] = useState([]);
  const [week, setWeek] = useState(null);
  const [lines, setLines] = useState([]);
  const [legs, setLegs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [running, setRunning] = useState(false);

  const loadLines = useCallback(async (w) => {
    if (!w) { setLines([]); setLegs([]); return; }
    const lg = await supabase.from("empty_mile_audit_legs").select("*").eq("week_start", w).order("difference", { ascending: false });
    setLegs(lg.data ?? []);
    const { data, error: err } = await supabase.from("empty_mile_audit_lines").select("*").eq("week_start", w).order("flag", { ascending: false }).order("unit_number");
    if (err) setError(err.message); else setError(null);
    setLines(data ?? []);
  }, []);

  const loadWeeks = useCallback(async (keep) => {
    const { data, error: err } = await supabase.from("empty_mile_audit_lines").select("week_start").order("week_start", { ascending: false }).limit(2000);
    if (err) { setError(err.message); setLoading(false); return; }
    const list = [...new Set((data ?? []).map((r) => r.week_start))];
    setWeeks(list);
    const next = keep && list.includes(keep) ? keep : list[0] ?? null;
    setWeek(next);
    await loadLines(next);
    setLoading(false);
  }, [loadLines]);

  useEffect(() => { loadWeeks(null); }, [loadWeeks]);

  const selectWeek = async (w) => { setWeek(w); await loadLines(w); };
  const review = async (id, status, note) => {
    const { error: err } = await supabase.rpc("empty_mile_review", { p_id: id, p_status: status, p_note: note ?? null });
    if (err) return err.message;
    await loadLines(week);
    return null;
  };
  // Builds (or rebuilds) a week from Alvys + Samsara. Takes about a minute. weekStart must be a Tuesday.
  const run = async (weekStart) => {
    setRunning(true);
    const { data, error: err } = await supabase.functions.invoke("empty-mile-audit", { body: weekStart ? { week_start: weekStart } : {} });
    setRunning(false);
    if (err || data?.error) return err?.message || data.error;
    await loadWeeks(data?.week_start ?? week);
    return null;
  };
  return { weeks, week, lines, legs, loading, error, running, selectWeek, review, run };
}
