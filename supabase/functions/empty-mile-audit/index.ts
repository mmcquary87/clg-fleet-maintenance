// empty-mile-audit -- weekly payroll check: empty miles Alvys pays vs empty miles the truck actually drove (Samsara).
// READ-ONLY on Alvys and Samsara; it only writes empty_mile_audit_lines (one row per CLG truck per week). Changes no pay.
//   week = Monday 00:00 -> next Monday 00:00 Eastern. Trips picked up OR delivered in the week (finished statuses + In Transit).
//   Alvys side: trip LoadedMileage prorated over the days the trip spans (picked up -> delivered) so only the miles driven inside the week
//   count; EmptyMileage counted in the week the trip was picked up (the deadhead ends at pickup).
//   Samsara side: fuel-energy report distance per truck (same source as samsara-miles).
//   driven empty = Samsara miles - Alvys loaded miles;  difference = Alvys empty - driven empty (both shown raw).
//   Flag = Samsara miles vs (Alvys loaded + empty) x the week's FLEET NORM (median Samsara/Alvys ratio): routed miles run below actual
//   driving on every truck, so only trucks far from that norm are flagged.
//   Trucks WITHOUT an ELD (Penske sub trucks, no samsara_vehicle_id) are audited by the TRAILER they haul: the trailer's Samsara GPS track
//   between pickup and delivery (clipped to the week) vs Alvys loaded miles for that leg. Bobtail/empty-truck miles can't be seen from a trailer,
//   so Alvys empty miles are shown for these trucks but not verified.
// Runs Mondays 7 AM ET for the week just ended (pg_cron -> run_empty_mile_audit()), or on demand: POST { "week_start": "YYYY-MM-DD" } (a Monday)
// by a signed-in user who can see the Payroll audit page. Secrets: ALVYS_CLIENT_ID/SECRET, SAMSARA_API, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ALVYS_TOKEN_URL = "https://auth.alvys.com/oauth/token";
const ALVYS_API_BASE = "https://integrations.alvys.com/api/p/v1.0";
const SAMSARA_BASE = "https://api.samsara.com";
const RELEVANT_STATUSES = ["Delivered", "Completed", "Invoiced", "Paid"];
const PICKUP_STATUSES = [...RELEVANT_STATUSES, "In Transit"];
const PAGE_SIZE = 150, MAX_PAGES = 40, PAGE_GAP_MS = 300;
const METERS_PER_MILE = 1609.344;
const haversine = (a: number, b: number, c: number, d: number) => {
  const R = 3958.8, rad = Math.PI / 180, dLat = (c - a) * rad, dLng = (d - b) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
// Distance along a GPS track between two instants. Skips standstill jitter (<0.03 mi) and impossible jumps (>120 mph).
function trackMiles(points: { t: number; lat: number; lng: number }[], from: number, to: number) {
  let miles = 0, prev: { t: number; lat: number; lng: number } | null = null;
  for (const p of points) {
    if (p.t < from || p.t > to) continue;
    if (prev) {
      const d = haversine(prev.lat, prev.lng, p.lat, p.lng), hrs = (p.t - prev.t) / 3600000;
      if (d >= 0.03 && (hrs <= 0 || d / hrs <= 120)) miles += d;
    }
    prev = p;
  }
  return miles;
}

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// UTC instant of 00:00 Eastern on a calendar date (handles daylight saving).
function etMidnightUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  for (const off of [5, 4]) {
    const t = new Date(Date.UTC(y, m - 1, d, off, 0, 0));
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(t)) % 24;
    if (h === 0) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, 5));
}
const addDays = (dateStr: string, n: number) => { const t = new Date(dateStr + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const etToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const dow = (dateStr: string) => new Date(dateStr + "T12:00:00Z").getUTCDay(); // 0 = Sunday

async function alvysToken(): Promise<string> {
  const res = await fetch(ALVYS_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: Deno.env.get("ALVYS_CLIENT_ID"), client_secret: Deno.env.get("ALVYS_CLIENT_SECRET"), audience: "https://api.alvys.com/public/", grant_type: "client_credentials" }) });
  if (!res.ok) throw new Error(`Alvys token request failed (${res.status})`);
  return (await res.json()).access_token;
}

async function tripsBy(token: string, field: "PickupDateRange" | "DeliveryDateRange", statuses: string[], start: string, end: string) {
  const items: any[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let wait = 3000, text = "";
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${ALVYS_API_BASE}/trips/search`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ Page: page, PageSize: PAGE_SIZE, Status: statuses, [field]: { Start: start, End: end } }) });
      text = await res.text();
      if (res.ok) break;
      if (res.status === 429 && attempt < 5) { await sleep(wait); wait *= 2; continue; }
      throw new Error(`trips/search page ${page} failed (${res.status}): ${text.slice(0, 200)}`);
    }
    const j = JSON.parse(text);
    items.push(...(j.Items ?? []));
    if ((j.Items ?? []).length === 0 || items.length >= j.Total) break;
    await sleep(PAGE_GAP_MS);
  }
  return items;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  let role = "";
  try { role = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role") {
    const u = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: ok } = await u.rpc("can_see_page", { p_key: "payrollAudit" });
    if (ok !== true) return json({ error: "Not allowed" }, 403);
  }
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const body = await req.json().catch(() => ({}));
    // Default: the full Monday-Sunday week before the current one.
    let weekStart: string = body.week_start ?? addDays(addDays(etToday(), -((dow(etToday()) + 6) % 7)), -7);
    if (dow(weekStart) !== 1) return json({ error: "week_start must be a Monday" }, 400);
    const startUtc = etMidnightUtc(weekStart), endUtc = etMidnightUtc(addDays(weekStart, 7));

    const { data: rules } = await admin.from("dispatch_rules").select("key, value_num").like("key", "payroll_audit.%");
    const rule = (k: string, d: number) => Number(rules?.find((r) => r.key === k)?.value_num ?? d);
    const minMiles = rule("payroll_audit.min_miles", 75), minPct = rule("payroll_audit.min_pct", 10), lowPct = rule("payroll_audit.samsara_low_pct", 50);
    const ratioLow = rule("payroll_audit.trailer_ratio_low", 0.85), ratioHigh = rule("payroll_audit.trailer_ratio_high", 1.5);

    const { data: trucks, error: tErr } = await admin.from("units").select("id, number, alvys_asset_id, samsara_vehicle_id").eq("type", "Truck").not("alvys_asset_id", "is", null);
    if (tErr) throw tErr;
    const byAlvys = new Map((trucks ?? []).map((u) => [u.alvys_asset_id as string, u]));

    // Alvys
    const at = await alvysToken();
    const startMs = startUtc.getTime(), endMs = endUtc.getTime();
    const byId = new Map<string, any>();
    for (const t of await tripsBy(at, "DeliveryDateRange", RELEVANT_STATUSES, startUtc.toISOString(), endUtc.toISOString())) byId.set(t.Id, t);
    for (const t of await tripsBy(at, "PickupDateRange", PICKUP_STATUSES, startUtc.toISOString(), endUtc.toISOString())) byId.set(t.Id, t);
    const trips = [...byId.values()];
    // Share of a trip's loaded leg (picked up -> delivered) that falls inside the week.
    const loadedShare = (t: any) => {
      const a = Date.parse(t.PickedUpAt ?? t.PickupDate ?? ""), b = Date.parse(t.DeliveredAt ?? t.DeliveryDate ?? "");
      if (Number.isNaN(a) || Number.isNaN(b)) return null;
      if (b <= a) return a >= startMs && a < endMs ? 1 : 0;
      return Math.max(0, Math.min(b, endMs) - Math.max(a, startMs)) / (b - a);
    };
    const pickedUpInWeek = (t: any) => { const a = Date.parse(t.PickedUpAt ?? t.PickupDate ?? ""); return !Number.isNaN(a) && a >= startMs && a < endMs; };

    const lines = new Map<string, any>();
    const driverIds = new Set<string>();
    for (const t of trips) {
      const unit = byAlvys.get(t.Truck?.Id);
      if (!unit) continue; // carrier / owner-op trucks CLG doesn't run
      const share = loadedShare(t);
      if (share === null || (share === 0 && !pickedUpInWeek(t))) continue; // not in this week
      const l = lines.get(t.Truck.Id) ?? { unit, drivers: new Set<string>(), trips: 0, missing: 0, loaded: 0, empty: 0, dropHooks: 0, legs: [] as any[] };
      l.trips += 1;
      const loaded = t.LoadedMileage?.Distance?.Value, empty = t.EmptyMileage?.Distance?.Value;
      if (typeof loaded !== "number" || typeof empty !== "number") l.missing += 1;
      l.loaded += typeof loaded === "number" ? loaded * share : 0;
      if (pickedUpInWeek(t)) l.empty += typeof empty === "number" ? empty : 0;
      {
        const a = Date.parse(t.PickedUpAt ?? t.PickupDate ?? ""), b = Date.parse(t.DeliveredAt ?? t.DeliveryDate ?? ""), trl = t.Trailer?.Id || t.TrailerIds?.[0];
        if (trl && !Number.isNaN(a) && !Number.isNaN(b) && b > a && typeof loaded === "number") l.legs.push({ trailerAlvys: trl, from: Math.max(a, startMs), to: Math.min(b, endMs), loaded: loaded * share });
      }
      for (const s of t.Stops ?? []) if (["Drop", "Hook", "Drop&Hook"].includes(s.LoadingType)) l.dropHooks += 1;
      for (const d of [t.Driver1?.Id, t.Driver2?.Id]) if (d) { l.drivers.add(d); driverIds.add(d); }
      lines.set(t.Truck.Id, l);
    }
    const { data: drivers } = driverIds.size ? await admin.from("drivers").select("id, name").in("id", [...driverIds]) : { data: [] as any[] };
    const nameOf = new Map((drivers ?? []).map((d: any) => [d.id, d.name]));

    // Samsara: distance driven per truck for the same week.
    const vehicleToUnit = new Map<string, any>();
    for (const l of lines.values()) if (l.unit.samsara_vehicle_id) vehicleToUnit.set(l.unit.samsara_vehicle_id, l.unit);
    const samsaraMiles = new Map<string, number>();
    const samsaraKey = Deno.env.get("SAMSARA_API");
    if (vehicleToUnit.size > 0 && samsaraKey) {
      let after: string | undefined;
      while (true) {
        const u = new URL(`${SAMSARA_BASE}/fleet/reports/vehicles/fuel-energy`);
        u.searchParams.set("startDate", startUtc.toISOString()); u.searchParams.set("endDate", endUtc.toISOString());
        u.searchParams.set("vehicleIds", [...vehicleToUnit.keys()].join(",")); u.searchParams.set("energyType", "fuel");
        if (after) u.searchParams.set("after", after);
        const res = await fetch(u, { headers: { Authorization: `Bearer ${samsaraKey}` } });
        const text = await res.text();
        if (!res.ok) throw new Error(`Samsara fuel-energy report failed (${res.status}): ${text.slice(0, 200)}`);
        const j = JSON.parse(text);
        for (const r of j.data?.vehicleReports ?? []) {
          const unit = vehicleToUnit.get(r.vehicle?.id);
          if (unit) samsaraMiles.set(unit.id, (samsaraMiles.get(unit.id) ?? 0) + (r.distanceTraveledMeters ?? 0) / METERS_PER_MILE);
        }
        if (!j.pagination?.hasNextPage) break;
        after = j.pagination.endCursor;
      }
    }

    // Trucks with no ELD: measure the trailer they hauled instead.
    const noEld = [...lines.values()].filter((l) => !l.unit.samsara_vehicle_id);
    const trailerResult = new Map<string, { miles: number; loaded: number; legs: number; missingGps: number }>();
    if (noEld.length > 0 && samsaraKey) {
      const trailerAlvysIds = [...new Set(noEld.flatMap((l) => l.legs.map((g: any) => g.trailerAlvys)))];
      const { data: tUnits } = trailerAlvysIds.length ? await admin.from("units").select("alvys_asset_id, number").in("alvys_asset_id", trailerAlvysIds) : { data: [] as any[] };
      const numberOf = new Map((tUnits ?? []).map((u: any) => [u.alvys_asset_id, String(u.number)]));
      // Samsara trailer id by trailer name (same name = unit number match samsara-sync uses).
      const samsaraTrailerByName = new Map<string, string>();
      let tAfter: string | undefined;
      while (true) {
        const u = new URL(`${SAMSARA_BASE}/fleet/trailers`); u.searchParams.set("limit", "512"); if (tAfter) u.searchParams.set("after", tAfter);
        const res = await fetch(u, { headers: { Authorization: `Bearer ${samsaraKey}` } });
        if (!res.ok) break;
        const j = await res.json();
        for (const tr of j.data ?? []) samsaraTrailerByName.set(String(tr.name), tr.id);
        if (!j.pagination?.hasNextPage) break;
        tAfter = j.pagination.endCursor;
      }
      const wantIds = [...new Set(trailerAlvysIds.map((a) => samsaraTrailerByName.get(numberOf.get(a) ?? "")).filter(Boolean))] as string[];
      const tracks = new Map<string, { t: number; lat: number; lng: number }[]>();
      for (let i = 0; i < wantIds.length; i += 20) {
        let after: string | undefined;
        while (true) {
          const u = new URL(`${SAMSARA_BASE}/fleet/trailers/stats/history`);
          u.searchParams.set("startTime", startUtc.toISOString()); u.searchParams.set("endTime", endUtc.toISOString());
          u.searchParams.set("trailerIds", wantIds.slice(i, i + 20).join(",")); u.searchParams.set("types", "gps");
          if (after) u.searchParams.set("after", after);
          const res = await fetch(u, { headers: { Authorization: `Bearer ${samsaraKey}` } });
          if (!res.ok) throw new Error(`Samsara trailer history failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
          const j = await res.json();
          for (const tr of j.data ?? []) {
            const arr = tracks.get(tr.id) ?? [];
            for (const g of tr.gps ?? []) if (typeof g.latitude === "number") arr.push({ t: Date.parse(g.time), lat: g.latitude, lng: g.longitude });
            tracks.set(tr.id, arr);
          }
          if (!j.pagination?.hasNextPage) break;
          after = j.pagination.endCursor;
        }
      }
      for (const arr of tracks.values()) arr.sort((a, b) => a.t - b.t);
      for (const l of noEld) {
        let miles = 0, loaded = 0, legs = 0, missing = 0;
        for (const g of l.legs) {
          const sid = samsaraTrailerByName.get(numberOf.get(g.trailerAlvys) ?? "");
          const pts = sid ? tracks.get(sid) : undefined;
          if (!pts || pts.length < 2) { missing += 1; continue; }
          miles += trackMiles(pts, g.from, g.to); loaded += g.loaded; legs += 1;
        }
        trailerResult.set(l.unit.number, { miles, loaded, legs, missingGps: missing });
      }
    }

    // Fleet norm: median Samsara / Alvys ratio over trucks with enough miles to be meaningful.
    const ratios = [...lines.values()].map((l) => ({ sam: samsaraMiles.get(l.unit.id), alv: l.loaded + l.empty }))
      .filter((x) => x.sam !== undefined && x.alv >= 300 && x.sam >= (lowPct / 100) * x.alv).map((x) => x.sam! / x.alv).sort((a, b) => a - b);
    const norm = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 1;

    const rows = [...lines.entries()].map(([truckId, l]) => {
      const sam = samsaraMiles.has(l.unit.id) ? Math.round(samsaraMiles.get(l.unit.id)! * 10) / 10 : null;
      const loaded = Math.round(l.loaded * 10) / 10, empty = Math.round(l.empty * 10) / 10;
      const reasons: string[] = [];
      let flag = false, excess: number | null = null;
      const tr = trailerResult.get(l.unit.number);
      let method: "samsara_truck" | "trailer_gps" | "none" = sam === null ? "none" : "samsara_truck";
      if (sam === null && tr && tr.legs > 0) {
        method = "trailer_gps"; reasons.push("trailer_method", "empty_unverifiable");
        const ratio = tr.loaded > 0 ? tr.miles / tr.loaded : null;
        if (ratio !== null && (ratio < ratioLow || ratio > ratioHigh)) { flag = true; reasons.push(ratio > ratioHigh ? "trailer_miles_high" : "trailer_miles_low"); }
        if (tr.missingGps > 0) reasons.push("trailer_no_gps");
      } else if (sam === null) reasons.push("no_samsara");
      else if (sam < (lowPct / 100) * (loaded + empty)) reasons.push("samsara_low");
      else {
        excess = Math.round((sam - (loaded + empty) * norm) * 10) / 10;
        if (Math.abs(excess) >= minMiles && Math.abs(excess) >= (minPct / 100) * sam) { flag = true; reasons.push(excess > 0 ? "driven_more_than_paid" : "paid_more_than_driven"); }
      }
      if (l.missing > 0) { flag = true; reasons.push("missing_miles"); }
      if (l.drivers.size > 1) reasons.push("shared_truck");
      return {
        week_start: weekStart, truck_alvys_id: truckId, unit_number: l.unit.number,
        driver_names: [...l.drivers].map((d: string) => nameOf.get(d) ?? d).join(", "), driver_count: l.drivers.size,
        trips: l.trips, trips_missing_miles: l.missing, alvys_loaded: loaded, alvys_empty: empty, samsara_miles: sam,
        norm_factor: Math.round(norm * 1000) / 1000, excess_vs_norm: excess,
        method, trailer_miles: tr && tr.legs > 0 ? Math.round(tr.miles * 10) / 10 : null, trailer_alvys_loaded: tr && tr.legs > 0 ? Math.round(tr.loaded * 10) / 10 : null, trailer_legs: tr?.legs ?? 0,
        drop_hooks: l.dropHooks, flag, reasons, generated_at: new Date().toISOString(),
      };
    });
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await admin.from("empty_mile_audit_lines").upsert(rows.slice(i, i + 100), { onConflict: "week_start,truck_alvys_id" });
      if (error) throw new Error(`upsert failed: ${error.message}`);
    }
    return json({ ok: true, week_start: weekStart, trips: trips.length, norm: Math.round(norm * 1000) / 1000, trucks: rows.length, flagged: rows.filter((r) => r.flag).length,
      cannotVerify: rows.filter((r) => r.reasons.includes("no_samsara") || r.reasons.includes("samsara_low")).length });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
