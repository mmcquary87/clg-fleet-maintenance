import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Which pages the signed-in user may see: role default + any per-person override set by an admin (Settings -> Page access).
// null until loaded (callers fall back to the old role rules meanwhile so the menu doesn't flicker).
export function useMyPages(userId) {
  const [pages, setPages] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!userId) return undefined;
    supabase.rpc("my_pages").then(({ data, error }) => { if (alive) setPages(error ? null : data); });
    return () => { alive = false; };
  }, [userId]);
  return pages;
}

// Admin: one person's pages -> { key: { allowed, default, custom } }.
export function usePageAccessAdmin(userId) {
  const [access, setAccess] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    if (!userId) { setAccess(null); return; }
    const { data, error: err } = await supabase.rpc("page_access_for_user", { p_user: userId });
    setError(err ? err.message : null);
    setAccess(err ? null : data);
  }, [userId]);
  useEffect(() => { load(); }, [load]);
  const setPage = async (key, allowed) => {
    const { error: err } = await supabase.rpc("page_access_set", { p_user: userId, p_key: key, p_allowed: allowed });
    if (err) return err.message;
    await load();
    return null;
  };
  return { access, error, setPage };
}
