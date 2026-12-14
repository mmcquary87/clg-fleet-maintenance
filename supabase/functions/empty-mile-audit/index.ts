// empty-mile-audit -- weekly payroll check: empty miles Alvys pays vs empty miles the truck actually drove (Samsara).
// READ-ONLY on Alvys and Samsara; it only writes empty_mile_audit_lines (one row per CLG truck per week). Changes no pay.
//   Runs DAILY 7 AM ET: audits the payroll week-to-date through yesterday so corrections are small and fresh (Tuesday's run = the whole finished week).
//   week = PAYROLL WEEK: Tuesday 00:00 -> next Tuesday 00:00 Eastern (Tuesday through Monday 23:59). Trips picked up OR delivered in the week (finished statuses + In Transit).
//   Alvys side: trip LoadedMileage prorated over the days the trip spans (picked up -> delivered) so only the miles driven inside the week
//   count; EmptyMileage counted in the week the trip was picked up (the deadhead ends at pickup).
//   Samsara side: the truck's ODOMETER (the weekly fuel-energy report overstates miles by 6-32% against odometer and raw GPS, which agree).
//   EVERY EMPTY LEG is audited: from each delivery to the truck's next pickup, odometer(pickup) - odometer(delivery) = actual empty miles,
//   shown next to the empty miles Alvys has on the next trip. Alvys is accurate on short moves but far too low on long repositioning legs.
//   Line flag = the week's legs differ from Alvys by at least payroll_audit.min_miles (either direction), or a trip has no miles.
//   Trucks WITHOUT an ELD (Penske sub trucks, no samsara_vehicle_id) are audited by the TRAILER they haul: the trailer's Samsara GPS track
//   between pickup and delivery (clipped to the week) vs Alvys loaded miles for that leg. Bobtail/empty-truck miles can't be seen from a trailer,
//   so Alvys empty miles are shown for these trucks but not verified.
// Runs Tuesdays 7 AM ET for the payroll week just ended (pg_cron -> run_empty_mile_audit()), or on demand: POST { "week_start": "YYYY-MM-DD" } (a Tuesday)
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
    // Default: the payroll week containing YESTERDAY, audited through the end of yesterday (week-to-date; on Tuesday that is the whole prior week).
    const yesterday = addDays(etToday(), -1);
    let weekStart: string = body.week_start ?? addDays(yesterday, -((dow(yesterday) + 5) % 7));
    if (dow(weekStart) !== 2) return json({ error: "week_start must be a Tuesday (payroll weeks run Tuesday to Monday)" }, 400);
    const throughExcl = addDays(weekStart, 7) < etToday() ? addDays(weekStart, 7) : etToday(); // exclusive end date; never audit today (still in progress)
    if (throughExcl <= weekStart) return json({ error: "Nothing to audit yet: that payroll week has not had a full day" }, 400);
    const throughDate = addDays(throughExcl, -1);
    const startUtc = etMidnightUtc(weekStart), endUtc = etMidnightUtc(throughExcl);

    const { data: rules } = await admin.from("dispatch_rules").select("key, value_num").like("key", "payroll_audit.%");
    const rule = (k: string, d: number) => Number(rules?.find((r) => r.key === k)?.value_num ?? d);
    const minMiles = rule("payroll_audit.min_miles", 75), minPct = rule("payroll_audit.min_pct", 10), lowPct = rule("payroll_audit.samsara_low_pct", 50); void lowPct; void minPct;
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
    // Trips delivered in the 5 days before the week: they are the "previous trip" for the first empty leg of the week.
    for (const t of await tripsBy(at, "DeliveryDateRange", RELEVANT_STATUSES, new Date(startMs - 5 * 24 * 3600 * 1000).toISOString(), startUtc.toISOString())) if (!byId.has(t.Id)) byId.set(t.Id, t);
    const trips = [...byId.values()];
    // Share of a trip's loaded leg (picked up -> delivered) that falls inside the week.
    const loadedShare = (t: any) => {
      const a = Date.parse(t.PickedUpAt ?? t.PickupDate ?? ""), b = Date.parse(t.DeliveredAt ?? t.DeliveryDate ?? "");
      if (Number.isNaN(a) || Number.isNaN(b)) return null;
      if (b <= a) return a >= startMs && a < endMs ? 1 : 0;
      return Math.max(0, Math.min(b, endMs) - Math.max(a, startMs)) / (b - a);
    };
    const pickedUpInWeek = (t: any) => { const a = Date.parse(t.PickedUpAt ?? t.PickupDate ?? ""); return !Number.isNaN(a) && a >= startMs && a < endMs; };

    // Every trip per truck (including the predecessors), in pickup order, for the empty-leg audit.
    const seqByTruck = new Map<string, any[]>();
    for (const t of trips) {
      if (!t.Truck?.Id) continue;
      const a = Date.parse(t.PickedUpAt ?? t.PickupDate ?? ""), b = Date.parse(t.DeliveredAt ?? t.DeliveryDate ?? "");
      const arr = seqByTruck.get(t.Truck.Id) ?? [];
      arr.push({ load: t.LoadNumber, pickedUp: a, delivered: b, empty: typeof t.EmptyMileage?.Distance?.Value === "number" ? t.EmptyMileage.Distance.Value : 0,
        route: (t.Stops ?? []).map((x: any) => x.Address?.City).filter(Boolean) });
      seqByTruck.set(t.Truck.Id, arr);
    }
    for (const arr of seqByTruck.values()) arr.sort((x, y) => x.pickedUp - y.pickedUp);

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

    // Samsara: the truck's odometer at the week edges, and at each delivery / next pickup (nearest reading within 45 minutes).
    const samsaraMiles = new Map<string, number>();          // odometer miles for the week, by unit id
    const legsByUnit = new Map<string, any[]>();
    const samsaraKey = Deno.env.get("SAMSARA_API");
    const odoAt = async (vehicleId: string, ms: number, halfWindowMin = 45) => {
      const u = new URL(`${SAMSARA_BASE}/fleet/vehicles/stats/history`);
      u.searchParams.set("vehicleIds", vehicleId); u.searchParams.set("types", "obdOdometerMeters");
      u.searchParams.set("startTime", new Date(ms - halfWindowMin * 60000).toISOString()); u.searchParams.set("endTime", new Date(ms + halfWindowMin * 60000).toISOString());
      const res = await fetch(u, { headers: { Authorization: `Bearer ${samsaraKey}` } });
      if (!res.ok) return null;
      const j = await res.json();
      const r = ((j.data?.[0]?.obdOdometerMeters ?? []) as any[]).map((x) => ({ t: Date.parse(x.time), m: x.value })).sort((p, q) => Math.abs(p.t - ms) - Math.abs(q.t - ms))[0];
      return r ? (r.m as number) : null;
    };
    const eldLines = [...lines.entries()].filter(([, l]) => l.unit.samsara_vehicle_id);
    // Stored end-of-day odometer readings (unit_odometer_daily): the day before the week and the last audited day.
    const dailyBefore = new Map<string, number>(), dailyAfter = new Map<string, number>();
    {
      const unitIds = eldLines.map(([, l]) => l.unit.id);
      const { data: dr } = unitIds.length ? await admin.from("unit_odometer_daily").select("unit_id, reading_date, odometer_miles").in("unit_id", unitIds).in("reading_date", [addDays(weekStart, -1), throughDate]) : { data: [] as any[] };
      for (const r of dr ?? []) (r.reading_date === addDays(weekStart, -1) ? dailyBefore : dailyAfter).set(r.unit_id, Number(r.odometer_miles));
    }
    if (samsaraKey) {
      let next = 0;
      const worker = async () => {
        while (next < eldLines.length) {
          const [truckId, l] = eldLines[next++];
          const vid = l.unit.samsara_vehicle_id as string;
          // Weekly miles: stored daily readings first; otherwise the nearest Samsara readings at the week edges.
          if (dailyBefore.has(l.unit.id) && dailyAfter.has(l.unit.id)) {
            const miles = dailyAfter.get(l.unit.id)! - dailyBefore.get(l.unit.id)!;
            if (miles >= 0 && miles <= 6000) samsaraMiles.set(l.unit.id, miles);
          } else {
            const o0 = await odoAt(vid, startMs, 36 * 60), o1 = await odoAt(vid, endMs - 1, 36 * 60);
            if (o0 !== null && o1 !== null && o1 >= o0 && (o1 - o0) / METERS_PER_MILE <= 6000) samsaraMiles.set(l.unit.id, (o1 - o0) / METERS_PER_MILE);
          } 
          const seq = seqByTruck.get(truckId) ?? [];
          const legs: any[] = [];
          for (let i = 1; i < seq.length; i++) {
            const a = seq[i - 1].delivered, b = seq[i].pickedUp;
            if (Number.isNaN(a) || Number.isNaN(b) || b <= a || b < startMs || b >= endMs) continue;
            const oa = await odoAt(vid, a), ob = await odoAt(vid, b);
            legs.push({
              after_load: seq[i - 1].load, next_load: seq[i].load, delivered_in: seq[i - 1].route[seq[i - 1].route.length - 1] ?? null, pickup_in: seq[i].route[0] ?? null,
              delivered_at: new Date(a).toISOString(), picked_up_at: new Date(b).toISOString(), gap_hours: Math.round(((b - a) / 3600000) * 10) / 10,
              actual_miles: oa !== null && ob !== null && ob >= oa ? Math.round(((ob - oa) / METERS_PER_MILE) * 10) / 10 : null, alvys_empty: seq[i].empty,
            });
          }
          legsByUnit.set(l.unit.id, legs);
        }
      };
      await Promise.all(Array.from({ length: 5 }, worker));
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

    const legRows: any[] = [];
    const rows = [...lines.entries()].map(([truckId, l]) => {
      const sam = samsaraMiles.has(l.unit.id) ? Math.round(samsaraMiles.get(l.unit.id)! * 10) / 10 : null;
      const loaded = Math.round(l.loaded * 10) / 10, empty = Math.round(l.empty * 10) / 10;
      const reasons: string[] = [];
      let flag = false;
      const tr = trailerResult.get(l.unit.number);
      let method: "samsara_truck" | "trailer_gps" | "none" = l.unit.samsara_vehicle_id ? "samsara_truck" : "none";
      let actualEmpty: number | null = null, alvysEmptyLegs: number | null = null, legsCount = 0, other: number | null = null;
      if (!l.unit.samsara_vehicle_id && tr && tr.legs > 0) {
        method = "trailer_gps"; reasons.push("trailer_method", "empty_unverifiable");
        const ratio = tr.loaded > 0 ? tr.miles / tr.loaded : null;
        if (ratio !== null && (ratio < ratioLow || ratio > ratioHigh)) { flag = true; reasons.push(ratio > ratioHigh ? "trailer_miles_high" : "trailer_miles_low"); }
        if (tr.missingGps > 0) reasons.push("trailer_no_gps");
      } else if (!l.unit.samsara_vehicle_id) reasons.push("no_samsara");
      else {
        const legs = (legsByUnit.get(l.unit.id) ?? []).filter((g) => g.actual_miles !== null);
        legsCount = legs.length;
        actualEmpty = Math.round(legs.reduce((a: number, g: any) => a + g.actual_miles, 0) * 10) / 10;
        alvysEmptyLegs = Math.round(legs.reduce((a: number, g: any) => a + g.alvys_empty, 0) * 10) / 10;
        const over = legs.reduce((a: number, g: any) => a + Math.max(0, g.actual_miles - g.alvys_empty), 0);
        const under = legs.reduce((a: number, g: any) => a + Math.max(0, g.alvys_empty - g.actual_miles), 0);
        if (over >= minMiles) { flag = true; reasons.push("driven_more_than_paid"); }
        if (under >= minMiles) { flag = true; reasons.push("paid_more_than_driven"); }
        if (sam === null) reasons.push("no_odometer");
        else other = Math.round((sam - loaded - actualEmpty) * 10) / 10;
        for (const g of legsByUnit.get(l.unit.id) ?? []) legRows.push({ week_start: weekStart, truck_alvys_id: truckId, unit_number: l.unit.number, ...g,
          flag: g.actual_miles !== null && Math.abs(g.actual_miles - g.alvys_empty) >= minMiles, generated_at: new Date().toISOString() });
      }
      if (l.missing > 0) { flag = true; reasons.push("missing_miles"); }
      if (l.drivers.size > 1) reasons.push("shared_truck");
      return {
        week_start: weekStart, through_date: throughDate, truck_alvys_id: truckId, unit_number: l.unit.number,
        driver_names: [...l.drivers].map((d: string) => nameOf.get(d) ?? d).join(", "), driver_count: l.drivers.size,
        trips: l.trips, trips_missing_miles: l.missing, alvys_loaded: loaded, alvys_empty: empty, samsara_miles: sam,
        norm_factor: null, excess_vs_norm: null,
        odometer_miles: sam, actual_empty: actualEmpty, alvys_empty_legs: alvysEmptyLegs, legs_count: legsCount, other_miles: other,
        method, trailer_miles: tr && tr.legs > 0 ? Math.round(tr.miles * 10) / 10 : null, trailer_alvys_loaded: tr && tr.legs > 0 ? Math.round(tr.loaded * 10) / 10 : null, trailer_legs: tr?.legs ?? 0,
        drop_hooks: l.dropHooks, flag, reasons, generated_at: new Date().toISOString(),
      };
    });
    await admin.from("empty_mile_audit_legs").delete().eq("week_start", weekStart);
    // A load can appear on more than one trip row; keep one leg per truck + next load.
    const uniqueLegs = [...new Map(legRows.map((g) => [`${g.truck_alvys_id}|${g.next_load}`, g])).values()];
    legRows.length = 0; legRows.push(...uniqueLegs);
    for (let i = 0; i < legRows.length; i += 100) {
      const { error } = await admin.from("empty_mile_audit_legs").upsert(legRows.slice(i, i + 100), { onConflict: "week_start,truck_alvys_id,next_load" });
      if (error) throw new Error(`legs upsert failed: ${error.message}`);
    }
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await admin.from("empty_mile_audit_lines").upsert(rows.slice(i, i + 100), { onConflict: "week_start,truck_alvys_id" });
      if (error) throw new Error(`upsert failed: ${error.message}`);
    }
    return json({ ok: true, week_start: weekStart, trips: trips.length, legs: legRows.length, trucks: rows.length, flagged: rows.filter((r) => r.flag).length,
      cannotVerify: rows.filter((r) => r.reasons.includes("no_samsara") || r.reasons.includes("samsara_low")).length });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
