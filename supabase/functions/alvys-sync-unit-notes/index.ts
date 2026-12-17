// CLG OS -- copy the Notes on each active Alvys truck/trailer into unit_notes (source 'alvys'), hourly (cron alvys-sync-unit-notes).
// READ-ONLY on Alvys. Each Alvys note (id, Description, User, Time) becomes one row keyed by its Alvys note id; edits in Alvys
// update the row, and a note deleted in Alvys is removed here. Notes typed in CLG OS (source 'os') are never touched.
// Units are matched by units.alvys_asset_id (set by alvys-sync-equipment). Service role only.
// Requires ALVYS_CLIENT_ID / ALVYS_CLIENT_SECRET.
import { createClient } from "npm:@supabase/supabase-js@2";

const B = "https://integrations.alvys.com/api/p/v1.0";
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function token(): Promise<string> {
  const r = await fetch("https://auth.alvys.com/oauth/token", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: Deno.env.get("ALVYS_CLIENT_ID"), client_secret: Deno.env.get("ALVYS_CLIENT_SECRET"), audience: "https://api.alvys.com/public/", grant_type: "client_credentials" }),
  });
  if (!r.ok) throw new Error(`Alvys token request failed (${r.status})`);
  return (await r.json()).access_token;
}

async function allActive(tok: string, kind: "trucks" | "trailers") {
  const items: any[] = [];
  for (let page = 0; page < 50; page++) { // Alvys Page is 0-indexed
    let res: Response | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await fetch(`${B}/${kind}/search`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ Page: page, PageSize: 200, Status: ["Active"] }) });
      if (res.status !== 429) break;
      await sleep(2000 * (attempt + 1));
    }
    if (!res!.ok) throw new Error(`${kind}/search page ${page} failed (${res!.status}): ${(await res!.text()).slice(0, 200)}`);
    const j = await res!.json();
    const got = j.Items ?? [];
    items.push(...got);
    if (got.length < 200) break;
  }
  return items;
}

Deno.serve(async (req) => {
  let role = "";
  try { role = JSON.parse(atob((req.headers.get("Authorization") ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role") return json({ error: "Service role only" }, 403);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const tok = await token();
    const records = [...await allActive(tok, "trucks"), ...await allActive(tok, "trailers")];

    const units: any[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from("units").select("id, alvys_asset_id").not("alvys_asset_id", "is", null).order("id").range(from, from + 999);
      if (error) throw error;
      units.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    const unitByAlvys = new Map(units.map((u) => [u.alvys_asset_id, u.id]));

    const rows: any[] = [];
    const seenUnits = new Set<string>();
    for (const r of records) {
      const unitId = unitByAlvys.get(r.Id);
      if (!unitId) continue;
      seenUnits.add(unitId);
      for (const n of Array.isArray(r.Notes) ? r.Notes : []) {
        const body = String(n?.Description ?? "").trim();
        if (!n?.id || !body) continue;
        rows.push({ unit_id: unitId, source: "alvys", alvys_note_id: String(n.id), body, author: n.User ?? null, noted_at: n.Time ?? new Date().toISOString(), created_by: null });
      }
    }
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("unit_notes").upsert(rows.slice(i, i + 500), { onConflict: "alvys_note_id" });
      if (error) throw error;
    }

    // Notes removed in Alvys: delete our copies, but only for units Alvys returned this run (a unit missing from the search
    // -- inactive, or a failed page -- keeps its notes).
    const keep = new Set(rows.map((r) => r.alvys_note_id));
    let removed = 0;
    const { data: existing, error: exErr } = await admin.from("unit_notes").select("id, unit_id, alvys_note_id").eq("source", "alvys");
    if (exErr) throw exErr;
    const gone = (existing ?? []).filter((e: any) => seenUnits.has(e.unit_id) && !keep.has(e.alvys_note_id)).map((e: any) => e.id);
    for (let i = 0; i < gone.length; i += 200) {
      const { error } = await admin.from("unit_notes").delete().in("id", gone.slice(i, i + 200));
      if (error) throw error;
      removed += Math.min(200, gone.length - i);
    }
    return json({ ok: true, alvysRecords: records.length, unitsMatched: seenUnits.size, notesUpserted: rows.length, notesRemoved: removed });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
