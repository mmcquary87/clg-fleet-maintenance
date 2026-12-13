import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Dispatch > Next moves: OS-proposed next actions with a ready-to-send message. People send; OS never does.
// All changes go through next_move_* database functions (they record who changed what).
export function useNextMoves() {
  const [moves, setMoves] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.from("next_moves").select("*").order("priority", { ascending: true }).order("created_at", { ascending: false }).limit(300);
    setError(err ? err.message : null);
    setMoves(data ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  const run = async (fn) => { const { error: err } = await fn(); if (err) return err.message; await load(); return null; };
  return {
    moves, loading, error, checking, reload: load,
    setStatus: (id, status, note) => run(() => supabase.rpc("next_move_set_status", { p_id: id, p_status: status, p_note: note ?? null })),
    saveDraft: (id, d) => run(() => supabase.rpc("next_move_edit", { p_id: id, p_recipient: d.recipient_name ?? "", p_contact: d.recipient_contact ?? "", p_subject: d.subject ?? "", p_body: d.body ?? "" })),
    add: (m) => run(() => supabase.rpc("next_move_add", { p_title: m.title, p_why: m.why ?? "", p_audience: m.audience, p_recipient: m.recipient_name ?? "", p_contact: m.recipient_contact ?? "", p_channel: m.channel, p_subject: m.subject ?? "", p_body: m.body ?? "", p_priority: m.priority ?? 2, p_kind: "other" })),
    // Looks for new rule-based moves right now (the schedule also does this every 15 minutes).
    checkNow: async () => { setChecking(true); const { error: err } = await supabase.rpc("generate_next_moves"); setChecking(false); if (err) return err.message; await load(); return null; },
  };
}
