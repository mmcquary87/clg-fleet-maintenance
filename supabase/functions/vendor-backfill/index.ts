// CLG OS -- repair shop database step 3: one-time backfill (spec 5.4). Service role only.
//
// mode "docs" (default): re-read stored invoices / receipts with the expanded scan-invoice extraction (vendorDetails) and
//   feed each to vendor_match_or_create(). Sources: inbound_receipts with a stored file (dismissed ones included -- they
//   can still carry a valid shop address) and work_order_documents of non-voided work orders.
//   * A work order document is linked to its work order's existing vendor when the names agree (shared distinctive word);
//     otherwise it is matched like any receipt. A work order's vendor_id is never changed here.
//   * Cost saver: a document is skipped once its work order's shop already has street, city, state, ZIP and phone.
//   * Idempotent + resumable: every document gets a vendor_backfill_progress row; 'done' / 'skipped' rows are never read
//     again, 'error' rows are retried on a later run.
// mode "gps": for active shops still without any location, take a closed work order of theirs on a truck with Samsara,
//   read the truck's GPS history over the repair dates and use where it sat still the longest during shop hours (2 h minimum,
//   7 AM-7 PM Eastern, never the spot it was parked at both ends of the window) as an
//   approximate shop location (location_source 'gps_inferred', geocode_quality 'street', per the spec). Never used when
//   the shop has an address.
// mode "dupes": run duplicate detection (vendor_find_duplicates) once the documents are done.
//
// Each call handles `limit` items (default 8, docs run 4 at a time) and logs a line to sync_runs ('vendor-backfill').

import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MEDIA: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };
const GENERIC = new Set(["truck", "trucks", "tire", "tires", "service", "services", "repair", "repairs", "center", "centre", "inc", "llc", "co", "and",
  "the", "of", "auto", "diesel", "fleet", "shop", "trailer", "trailers", "commercial", "parts", "sales", "equipment", "mobile", "road"]);

const words = (s: string | null | undefined) =>
  new Set(String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2 && !GENERIC.has(w)));
const namesAgree = (a: string | null | undefined, b: string | null | undefined) => {
  const A = words(a), B = words(b);
  for (const w of A) if (B.has(w)) return true;
  return false;
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

Deno.serve(async (req) => {
  const auth = req.headers.get("Authorization") ?? "";
  let role = "";
  try { role = JSON.parse(atob(auth.replace(/^Bearer\s+/i, "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role") return json({ error: "Service role only" }, 403);

  const started = new Date().toISOString();
  const body = await req.json().catch(() => ({}));
  const mode = String(body?.mode ?? "docs");
  const limit = Math.min(Number(body?.limit) || 8, 40);
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const stats: Record<string, number> = {};
  const bump = (k: string) => { stats[k] = (stats[k] ?? 0) + 1; };
  const errors: string[] = [];

  const progress = async (source: string, id: string, status: string, extra: Record<string, unknown> = {}) => {
    const { error } = await admin.from("vendor_backfill_progress").upsert({ source, source_id: id, status, processed_at: new Date().toISOString(), ...extra });
    if (error) errors.push(`progress ${id}: ${error.message}`);
    bump(`${source}:${status}`);
  };

  try {
    if (mode === "dupes") {
      const { data, error } = await admin.rpc("vendor_find_duplicates", { p_threshold: 0.6 });
      if (error) throw error;
      stats.duplicate_candidates_added = Number(data ?? 0);
    } else if (mode === "gps") {
      await runGps(admin, limit, progress, bump, errors);
    } else {
      await runDocs(admin, limit, progress, bump, errors);
    }
    const { data: report } = await admin.rpc("vendor_backfill_report");
    await admin.from("sync_runs").insert({ job: "vendor-backfill", started_at: started, finished_at: new Date().toISOString(), ok: errors.length === 0,
      error: errors.length ? errors.slice(0, 5).join(" | ") : null, summary: `${mode}: ${JSON.stringify(stats)}` });
    return json({ mode, stats, errors, report });
  } catch (e) {
    const msg = e instanceof Error ? e.message : (e && typeof e === "object" && "message" in e) ? String((e as { message: unknown }).message) : String(e);
    await admin.from("sync_runs").insert({ job: "vendor-backfill", started_at: started, finished_at: new Date().toISOString(), ok: false, error: msg, summary: mode });
    return json({ error: msg, stats, errors }, 500);
  }
});

// deno-lint-ignore no-explicit-any
type Admin = any;

async function runDocs(admin: Admin, limit: number, progress: Function, bump: Function, errors: string[]) {
  const { data: doneRows } = await admin.from("vendor_backfill_progress").select("source, source_id, status, vendor_id").in("source", ["wo_doc", "receipt"]);
  const done = new Set((doneRows ?? []).filter((r: any) => r.status !== "error").map((r: any) => `${r.source}:${r.source_id}`));
  const readPerShop = new Map<string, number>();
  for (const r of doneRows ?? []) if (r.status === "done" && r.vendor_id) readPerShop.set(r.vendor_id, (readPerShop.get(r.vendor_id) ?? 0) + 1);

  // receipts first (few, and often shops we've never seen), then work order documents grouped by shop
  const { data: receipts } = await admin.from("inbound_receipts").select("id, storage_path, file_name, extracted, received_at").not("storage_path", "is", null);
  const { data: docs } = await admin.from("work_order_documents")
    .select("id, storage_path, file_name, created_at, work_order:work_orders(id, vendor_id, voided, date_opened, date_closed, vendor:vendors(id, name, street, city, state, zip, phone_normalized))")
    .order("created_at", { ascending: false });

  type Item = { source: "receipt" | "wo_doc"; id: string; path: string; file: string; wo?: any; fallbackDate?: string | null };
  const items: Item[] = [];
  for (const r of receipts ?? []) if (!done.has(`receipt:${r.id}`)) items.push({ source: "receipt", id: r.id, path: r.storage_path, file: r.file_name ?? r.storage_path, fallbackDate: r.received_at?.slice(0, 10) });
  const wos = (docs ?? []).filter((d: any) => !done.has(`wo_doc:${d.id}`))
    .sort((a: any, b: any) => String(a.work_order?.vendor_id ?? "~").localeCompare(String(b.work_order?.vendor_id ?? "~")));
  for (const d of wos) items.push({ source: "wo_doc", id: d.id, path: d.storage_path, file: d.file_name ?? d.storage_path, wo: d.work_order, fallbackDate: d.work_order?.date_closed ?? d.work_order?.date_opened });

  // Skips that need no API call don't count against the batch.
  const work: Item[] = [];
  const shopsInBatch = new Set<string>();
  for (const it of items) {
    if (work.length >= limit) break;
    if (it.source === "wo_doc") {
      const wo = it.wo, v = wo?.vendor;
      if (!wo || wo.voided) { await progress("wo_doc", it.id, "skipped", { note: "voided or missing work order" }); continue; }
      if (v && ((v.street && v.city && v.state && v.zip && v.phone_normalized) || (v.street && v.city && v.state && (readPerShop.get(v.id) ?? 0) >= 3))) {
        await progress("wo_doc", it.id, "skipped", { vendor_id: v.id, note: "shop already has its address" }); continue;
      }
      if (v && shopsInBatch.has(v.id)) continue; // one document per shop per batch; the rest wait for the next run
      if (v) shopsInBatch.add(v.id);
    }
    const ext = String(it.file).toLowerCase().split(".").pop() ?? "";
    if (!MEDIA[ext] && !String(it.path).toLowerCase().endsWith(".pdf")) {
      await progress(it.source, it.id, "skipped", { note: `unsupported file type .${ext}` }); continue;
    }
    work.push(it);
  }

  await pool(work, 4, async (it) => {
    try {
      const ext = String(it.file).toLowerCase().split(".").pop() ?? "";
      const mediaType = MEDIA[ext] ?? "application/pdf";
      const { data: blob, error: dlErr } = await admin.storage.from("invoices").download(it.path);
      if (dlErr && /not found/i.test(dlErr.message ?? "")) { await progress(it.source, it.id, "skipped", { note: "file missing from storage" }); return; }
      if (dlErr || !blob) throw new Error(`download: ${dlErr?.message ?? "no file"}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.length > 15 * 1024 * 1024) { await progress(it.source, it.id, "skipped", { note: "file over 15 MB" }); return; }
      const scanRes = await fetch(`${SUPABASE_URL}/functions/v1/scan-invoice`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
        body: JSON.stringify({ fileBase64: bytesToBase64(bytes), mediaType }),
      });
      const ex = await scanRes.json();
      if (!scanRes.ok || ex.error) throw new Error(`scan: ${ex.error ?? scanRes.status}`);
      const details = ex.vendorDetails ?? {};
      const extractedName = details.name ?? ex.vendor;
      const linkTo = it.source === "wo_doc" && it.wo?.vendor_id && namesAgree(extractedName, it.wo?.vendor?.name) ? it.wo.vendor_id : null;
      const seen = /^\d{4}-\d{2}-\d{2}$/.test(String(ex.date ?? "")) ? ex.date : it.fallbackDate ?? null;
      const { data: m, error: mErr } = await admin.rpc("vendor_match_or_create", {
        p_details: details, p_raw: typeof ex.vendor === "string" ? ex.vendor : null, p_vendor_id: linkTo, p_seen_on: seen, p_source: "receipt",
      });
      if (mErr) throw new Error(`match: ${mErr.message}`);
      const note = it.source === "wo_doc" && it.wo?.vendor_id && !linkTo && m?.vendor_id && m.vendor_id !== it.wo.vendor_id
        ? `document shop "${extractedName}" differs from the work order's vendor "${it.wo?.vendor?.name}" -- work order left as is` : null;
      await progress(it.source, it.id, m?.vendor_id ? "done" : "skipped", {
        vendor_id: m?.vendor_id ?? null, matched_by: m?.matched_by ?? null, created_vendor: !!m?.created, filled: m?.filled ?? [],
        note: note ?? (m?.vendor_id ? null : "no shop name on the document"),
      });
      if (m?.vendor_id && (m.filled ?? []).length) bump("shops_updated");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${it.source} ${it.id}: ${msg}`);
      await progress(it.source, it.id, "error", { note: msg.slice(0, 500) });
    }
  });
}

async function runGps(admin: Admin, limit: number, progress: Function, bump: Function, errors: string[]) {
  const key = Deno.env.get("SAMSARA_API");
  if (!key) throw new Error("SAMSARA_API secret not set");
  const { data: tried } = await admin.from("vendor_backfill_progress").select("source_id").eq("source", "gps");
  const triedIds = new Set((tried ?? []).map((r: any) => r.source_id));
  const { data: shops } = await admin.from("vendors").select("id, name")
    .is("lat", null).is("street", null).is("city", null).neq("status", "do_not_use").limit(500);
  const todo = (shops ?? []).filter((s: any) => !triedIds.has(s.id)).slice(0, limit);

  for (const s of todo) {
    try {
      // the shop's most recent closed, non-voided work order on a truck Samsara tracks
      const { data: wos } = await admin.from("work_orders")
        .select("id, date_opened, date_closed, unit:units(number, samsara_vehicle_id)")
        .eq("vendor_id", s.id).eq("voided", false).not("date_closed", "is", null).order("date_closed", { ascending: false }).limit(10);
      const wo = (wos ?? []).find((w: any) => w.unit?.samsara_vehicle_id && w.date_opened && w.date_closed
        && (Date.parse(w.date_closed) - Date.parse(w.date_opened)) <= 10 * 86400e3);
      if (!wo) { await progress("gps", s.id, "skipped", { vendor_id: s.id, note: "no closed work order on a Samsara truck" }); continue; }
      const start = new Date(`${wo.date_opened}T05:00:00Z`).toISOString();
      const end = new Date(Date.parse(`${wo.date_closed}T05:00:00Z`) + 86400e3).toISOString();
      const u = new URL("https://api.samsara.com/fleet/vehicles/stats/history");
      u.searchParams.set("vehicleIds", wo.unit.samsara_vehicle_id);
      u.searchParams.set("types", "gps");
      u.searchParams.set("startTime", start);
      u.searchParams.set("endTime", end);
      const pts: { t: number; lat: number; lng: number; speed: number; addr?: string }[] = [];
      let after: string | null = null;
      for (let page = 0; page < 10; page++) {
        if (after) u.searchParams.set("after", after);
        const r = await fetch(u, { headers: { Authorization: `Bearer ${key}` } });
        if (!r.ok) throw new Error(`Samsara ${r.status}`);
        const j = await r.json();
        for (const v of j.data ?? []) for (const g of v.gps ?? []) {
          pts.push({ t: Date.parse(g.time), lat: g.latitude, lng: g.longitude, speed: g.speedMilesPerHour ?? 0, addr: g.reverseGeo?.formattedLocation });
        }
        if (!j.pagination?.hasNextPage) break;
        after = j.pagination.endCursor;
      }
      pts.sort((a, b) => a.t - b.t);
      // Dwell per ~100 m cell while stopped -- shop hours only (7 AM-7 PM Eastern), so an overnight park doesn't win, and
      // never the spot where the truck sat at both the start and the end of the window (its yard / parking spot).
      const cellOf = (q: { lat: number; lng: number }) => `${q.lat.toFixed(3)},${q.lng.toFixed(3)}`;
      const firstStop = pts.find((q) => q.speed <= 2), lastStop = [...pts].reverse().find((q) => q.speed <= 2);
      const parkCell = firstStop && lastStop && cellOf(firstStop) === cellOf(lastStop) ? cellOf(firstStop) : null;
      const etHour = (t: number) => Number(new Date(t).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })) % 24;
      const cells = new Map<string, { ms: number; lat: number; lng: number; n: number; addr?: string }>();
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i];
        if (p.speed > 2) continue;
        const h = etHour(p.t);
        if (h < 7 || h >= 19) continue;
        if (cellOf(p) === parkCell) continue;
        const dt = Math.min(pts[i + 1].t - p.t, 3 * 3600e3);
        const k = cellOf(p);
        const c = cells.get(k) ?? { ms: 0, lat: 0, lng: 0, n: 0 };
        c.ms += dt; c.lat += p.lat; c.lng += p.lng; c.n++; c.addr = c.addr ?? p.addr;
        cells.set(k, c);
      }
      const best = [...cells.values()].sort((a, b) => b.ms - a.ms)[0];
      if (!best || best.ms < 2 * 3600e3) { await progress("gps", s.id, "skipped", { vendor_id: s.id, note: `no 2 h stop found (${pts.length} GPS points)` }); continue; }
      const lat = best.lat / best.n, lng = best.lng / best.n;
      const { data: cur } = await admin.from("vendors").select("lat, street, city, field_sources").eq("id", s.id).single();
      if (cur?.lat != null || cur?.street || cur?.city) { await progress("gps", s.id, "skipped", { vendor_id: s.id, note: "shop got an address meanwhile" }); continue; }
      const fs = { ...(cur?.field_sources ?? {}), location: { source: "gps_inferred", at: new Date().toISOString(), work_order_id: wo.id } };
      const { error: upErr } = await admin.from("vendors").update({
        lat, lng, geocode_quality: "street", geocoded_at: new Date().toISOString(), location_source: "gps_inferred", field_sources: fs,
      }).eq("id", s.id);
      if (upErr) throw new Error(upErr.message);
      await progress("gps", s.id, "done", { vendor_id: s.id, matched_by: "gps", filled: ["lat", "lng"],
        note: `truck ${wo.unit.number} sat ${Math.round(best.ms / 3600e3)} h${best.addr ? ` near ${best.addr}` : ""} (work order ${wo.date_opened}..${wo.date_closed})` });
      bump("shops_located_by_gps");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`gps ${s.name}: ${msg}`);
      await progress("gps", s.id, "error", { vendor_id: s.id, note: msg.slice(0, 500) });
    }
  }
}
