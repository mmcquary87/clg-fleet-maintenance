import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { getCurrentUserName } from "../lib/currentUserName";

// Dispatch > Chains (record-only). Reads the latest run's proposals + legs, builds a new run via the
// dispatch-build-chains edge function, and records Accept / Reject on a proposal. Accept does NOT write
// to Alvys in this phase -- it only records the decision here.
export function useDispatchChains() {
  const [run, setRun] = useState(null);
  const [proposals, setProposals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data: runs, error: runErr } = await supabase
      .from("chain_runs").select("*").order("run_at", { ascending: false }).limit(1);
    if (runErr) { setError(runErr.message); setLoading(false); return; }
    const latest = runs?.[0] ?? null;
    setRun(latest);
    if (!latest) { setProposals([]); setError(null); setLoading(false); return; }

    // The latest run's proposals, plus any earlier ones a planner already accepted (they stay on the page
    // until acted on in Alvys -- a new run only supersedes proposals that were still "proposed").
    const { data: props, error: propErr } = await supabase
      .from("chain_proposals").select("*")
      .or(`run_id.eq.${latest.id},status.eq.accepted`)
      .order("tier", { ascending: true }).order("driver_name", { ascending: true });
    if (propErr) { setError(propErr.message); setProposals([]); setLoading(false); return; }

    const ids = (props ?? []).map((p) => p.id);
    let legs = [];
    if (ids.length) {
      const { data: legRows, error: legErr } = await supabase
        .from("chain_proposal_legs").select("*").in("proposal_id", ids).order("seq", { ascending: true });
      if (legErr) { setError(legErr.message); setProposals([]); setLoading(false); return; }
      legs = legRows ?? [];
    }
    const byProposal = new Map();
    for (const l of legs) {
      if (!byProposal.has(l.proposal_id)) byProposal.set(l.proposal_id, []);
      byProposal.get(l.proposal_id).push(l);
    }
    setError(null);
    setProposals((props ?? []).map((p) => ({ ...p, legs: byProposal.get(p.id) ?? [] })));
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Returns an error message or null.
  // options.includeCapLog: also consider CapLog freight as a connecting load (hidden everywhere else).
  const build = async (options = {}) => {
    setBuilding(true);
    const { data, error: fnErr } = await supabase.functions.invoke("dispatch-build-chains", { body: { includeCapLog: options.includeCapLog === true } });
    setBuilding(false);
    if (fnErr) {
      let msg = fnErr.message;
      try { const body = await fnErr.context?.json?.(); if (body?.error) msg = body.error; } catch { /* keep message */ }
      return msg;
    }
    if (data?.error) return data.error;
    await load();
    return null;
  };

  // status: "accepted" | "rejected". Returns an error message or null.
  const decide = async (id, status) => {
    const who = await getCurrentUserName();
    const { error: err } = await supabase.from("chain_proposals")
      .update({ status, decided_by: who, decided_at: new Date().toISOString() })
      .eq("id", id).eq("status", "proposed");
    if (err) return err.message;
    await load();
    return null;
  };

  return { run, proposals, loading, building, error, build, decide, reload: load };
}
