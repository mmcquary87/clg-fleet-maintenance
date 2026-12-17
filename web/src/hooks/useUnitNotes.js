import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Fleet -> Units: maintenance notes per unit (unit_notes). Two sources: notes copied hourly from the Alvys truck/trailer record
// (source 'alvys', read-only here) and notes typed in CLG OS (source 'os'). Resolved OS notes are kept but hidden by default.
// byUnitId[unitId] = open notes, newest first.
export function useUnitNotes() {
  const [byUnitId, setByUnitId] = useState({});
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error: err } = await supabase.from("unit_notes")
        .select("id, unit_id, source, body, author, noted_at, resolved_at, created_by")
        .is("resolved_at", null).order("noted_at", { ascending: false }).range(from, from + 999);
      if (err) { setError(err.message); return; }
      all.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    const m = {};
    for (const n of all) (m[n.unit_id] ??= []).push(n);
    setError(null);
    setByUnitId(m);
  }, []);

  useEffect(() => { load(); }, [load]);

  const addNote = async (unitId, body) => {
    const { data: u } = await supabase.auth.getUser();
    const { data: prof } = await supabase.from("profiles").select("full_name").eq("id", u?.user?.id).maybeSingle();
    const { error: err } = await supabase.from("unit_notes").insert({ unit_id: unitId, body: body.trim(), author: prof?.full_name || u?.user?.email || null, created_by: u?.user?.id });
    if (err) return err.message;
    await load();
    return null;
  };
  const resolveNote = async (noteId) => {
    const { data: u } = await supabase.auth.getUser();
    const { error: err } = await supabase.from("unit_notes").update({ resolved_at: new Date().toISOString(), resolved_by: u?.user?.email ?? null }).eq("id", noteId);
    if (err) return err.message;
    await load();
    return null;
  };

  return { byUnitId, error, addNote, resolveNote, reload: load };
}
