import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Company Brain (leadership page). Every read goes through a brain_* database function that checks the user's
// brain_access rows, so a user without access gets { error: "no_access" } and nothing else. Panels refresh every 15 min.
const REFRESH_MS = 15 * 60 * 1000;

// Who may see the Brain nav item / which panels. Used by Dashboard + Sidebar.
export function useBrainAccess(userId) {
  const [access, setAccess] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!userId) return undefined;
    supabase.rpc("brain_my_access").then(({ data, error }) => { if (alive) setAccess(error ? null : data); });
    return () => { alive = false; };
  }, [userId]);
  return access;
}

export function useBrain() {
  const [data, setData] = useState({ header: null, fleet: null, brokerage: null, brief: null, agents: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [building, setBuilding] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    const [header, fleet, brokerage, brief, agents] = await Promise.all([
      supabase.rpc("brain_header"), supabase.rpc("brain_dispatch_fleet"), supabase.rpc("brain_brokerage"),
      supabase.rpc("brain_latest_brief"), supabase.from("agents").select("key, department, entity, last_status, last_run_at"),
    ]);
    if (!alive.current) return;
    const firstErr = [header, fleet, brokerage, brief].find((r) => r.error)?.error;
    setError(firstErr ? firstErr.message : null);
    setData({ header: header.data, fleet: fleet.data, brokerage: brokerage.data, brief: brief.data, agents: agents.data ?? [] });
    setLoading(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { alive.current = false; clearInterval(t); };
  }, [load]);

  // Owner only: rebuild today's brief now (the scheduled run does this at 6:30 AM Eastern on weekdays).
  const buildBrief = async () => {
    setBuilding(true);
    const { error: err } = await supabase.functions.invoke("brain-morning-brief", { body: {} });
    setBuilding(false);
    if (err) return err.message;
    await load();
    return null;
  };

  return { ...data, loading, error, building, reload: load, buildBrief };
}

// Settings > Company Brain (owner only): users + panel access, customers, excluded names. Every change is an audited RPC.
export function useBrainAdmin() {
  const [users, setUsers] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [exclusions, setExclusions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const [u, c, e] = await Promise.all([
      supabase.rpc("brain_list_users"),
      supabase.from("brain_customers").select("*").order("entity").order("sort_order", { ascending: true, nullsFirst: false }),
      supabase.from("brain_exclusions").select("*").order("created_at", { ascending: true }),
    ]);
    setError(u.error?.message ?? c.error?.message ?? e.error?.message ?? null);
    setUsers(Array.isArray(u.data) ? u.data : []);
    setCustomers(c.data ?? []);
    setExclusions(e.data ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    const { error: err } = await fn();
    if (err) return err.message;
    await load();
    return null;
  };

  return {
    users, customers, exclusions, loading, error, reload: load,
    setAccess: (userId, panel, can) => run(() => supabase.rpc("brain_set_access", { p_user: userId, p_panel: panel, p_can: can })),
    setCustomer: (c, on, top) => run(() => supabase.rpc("brain_set_customer", { p_customer_id: c.customer_id, p_entity: c.entity, p_on: on, p_top: top })),
    syncCustomers: () => run(() => supabase.rpc("brain_sync_customers")),
    reorder: (entity, ids) => run(() => supabase.rpc("brain_reorder_customers", { p_entity: entity, p_ids: ids })),
    addExclusion: (kind, pattern, note) => run(() => supabase.rpc("brain_set_exclusion", { p_kind: kind, p_pattern: pattern, p_note: note ?? null })),
    removeExclusion: (id) => run(() => supabase.rpc("brain_remove_exclusion", { p_id: id })),
  };
}
