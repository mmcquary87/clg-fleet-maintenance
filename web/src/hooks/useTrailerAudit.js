import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Dispatch > Trailer audit: Alvys trailer assignments vs Samsara positions (read-only comparison done in the database).
export function useTrailerAudit() {
  const [audit, setAudit] = useState(null);
  const [coverage, setCoverage] = useState(null);
  const [loadingAudit, setLoadingAudit] = useState(null);
  const [agent, setAgent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    const [a, c, g, l] = await Promise.all([
      supabase.rpc("trailer_audit"), supabase.rpc("trailer_audit_coverage"),
      supabase.from("agents").select("key, last_run_at, last_status, schedule").eq("key", "clg-trailer-audit").maybeSingle(),
      supabase.rpc("trailer_loading_audit"),
    ]);
    setError(a.error?.message ?? c.error?.message ?? l.error?.message ?? null);
    setLoadingAudit(l.data ?? null);
    setAudit(a.data ?? null); setCoverage(c.data ?? null); setAgent(g.data ?? null); setLoading(false);
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 5 * 60 * 1000); return () => clearInterval(t); }, [load]);
  return { audit, coverage, loadingAudit, agent, loading, error, reload: load };
}
