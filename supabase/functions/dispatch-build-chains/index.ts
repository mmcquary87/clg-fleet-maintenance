// CLG OS -- Dispatch > Chains builder (reference logic: the clg-load-chain-builder skill).
//
// Builds each driver's next 2-4 moves, domino-style, until a wall (hours/miles, no fitting load, or the
// chain-length cap), names the gap lane, and saves the result as PROPOSALS (chain_runs / chain_proposals /
// chain_proposal_legs). RECORD-ONLY: it never writes to Alvys, never marks anything dispatched and never
// contacts a driver or customer. A planner accepts/rejects on the Chains screen; accepting only records
// the decision in CLG OS.
//
// Candidate loads: Open (new assignment), Covered/Queued/Reserved (driver not told -- free to swap) and
// Dispatched-but-not-picked-up (driver already told). A Dispatched load assigned to someone else is only
// offered when the new driver's deadhead is at least `replan_min_savings_miles` shorter. Anything picked
// up (In Transit, Delivered, Invoiced, ...) is never a candidate (the facts view already excludes it).
//
// Scoring (weights live in dispatch_rules): +gap fill, +past LBT, +revenue per total mile over the floor,
// -deadhead, -Alabama, -Mendez/AJC late risk (ETA outside 8am-2pm), -TN->South FL while Louisville is
// short. Not scored (no data yet): loaded-trailer bonus, Palatka/Owasso FIFO, DHL early-load.
// Fleets: flatbed-fleet drivers are only chained onto flatbed freight and van drivers never are (see rules
// fleet.flatbed_names / fleet.flatbed_pickups).
// Crossville: times are never changed -- a load is only chained if the SET appointment can be met.
// Utilization (2026-12-17): a driver who delivers with real drive time left that day (Samsara drive/shift clock) must not
// sit for a reload 1-2 days out. Their next pickup has to start within `planning.max_idle_hours` of being empty; if no load
// fits, the chain stops there and the gap names the market and the hours to fill ("source a load"), including the later
// reload that was skipped. Only a driver with little time left that day (under `planning.min_drive_hours_for_reload` of
// drive, or of shift) may wait for a next-day pickup, and only up to their 10-hour reset plus `planning.max_idle_hours`.
// Every hour of waiting also costs `chain_weight_idle_per_hour` in the score, so a load that keeps the truck rolling wins.
// Market-aware (2026-12-17): when the empty point is in a STRONG shipping market -- within `planning.strong_market_radius_miles`
// of a watched market that is short on trucks that day (Dispatch -> Pressure), or with at least `planning.strong_market_min_loads`
// open loads picking up within that radius in the next 24 h -- the "done for the day" cutoff drops to
// `planning.min_drive_hours_strong_market` (1 h): keep looking for freight while there is any real time left.
// Early-ship asks (2026-12-17): whenever a driver with hours would sit for a later pickup -- their own next planned load, or
// the nearest open (unassigned) reload -- the run drafts a Next moves task asking that load's customer whether it can ship
// earlier, from when the driver could be there. Draft only (nothing is sent); one open task per load (dedupe early:<load>);
// an open ask that a later run no longer needs is closed. Crossville appointments are never asked to move.
// Drivers are chained in rank order (Flex first); the first driver to take a load keeps it (the skill's
// "next-best option" conflict rule is not implemented yet).
//
// Chains a planner already ACCEPTED are kept: their loads and drivers stay out of later runs.
// CapLog freight (customers on excluded_customers) is not CLG's to move and is hidden everywhere else. It is only
// considered when the request asks for it ({ includeCapLog: true }), and then only as a CONNECTING load: after
// at least one CLG leg, at most one per chain, never scored as a gap fill, and tagged is_connector on the leg.
//
// Caller must be signed in as dispatcher / operations / admin (or use the service role).

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const HOUR = 3600e3;
const hav = (a: number, b: number, c: number, d: number) => {
  const r = Math.PI / 180;
  const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(Math.min(1, x)));
};
const etDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const etHour = (ms: number) => Number(new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })) % 24;
const etLabel = (ms: number) => new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const ts = (v: unknown) => (v ? new Date(String(v)).getTime() : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    // ---- who is calling
    const authHeader = req.headers.get("Authorization") ?? "";
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    let runBy = "service";
    const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await caller.auth.getUser();
    if (user) {
      const { data: prof } = await admin.from("profiles").select("role, full_name").eq("id", user.id).maybeSingle();
      if (!prof || !["dispatcher", "maintenance", "operations", "admin"].includes(prof.role)) return json({ error: "Only dispatchers, maintenance, operations and admins can build chains" }, 403);
      runBy = prof.full_name?.trim() || user.email || "unknown";
    } else {
      // Not a signed-in user: allow only a service-role token (e.g. a future schedule). verify_jwt has already
      // checked the signature at the gateway, so reading the role claim is safe.
      let role = "";
      try {
        const payload = authHeader.replace(/^Bearer\s+/i, "").split(".")[1];
        role = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))).role ?? "";
      } catch { /* not a JWT */ }
      if (role !== "service_role") return json({ error: "Not signed in" }, 401);
    }

    // ---- inputs
    const reqBody = await req.json().catch(() => ({}));
    const includeCapLog = reqBody?.includeCapLog === true;
    const { data: rulesRows, error: rulesErr } = await admin.from("dispatch_rules").select("key, value_num, value_text");
    if (rulesErr) throw rulesErr;
    const rule = (k: string, d: number) => { const v = rulesRows?.find((r) => r.key === k)?.value_num; return v === null || v === undefined ? d : Number(v); };
    const speed = rule("planning_speed_mph", 55), roadFactor = rule("road_distance_factor", 1.2);
    const maxDeadhead = rule("max_deadhead_miles", 150), maxLegs = rule("chain_max_legs", 4);
    const savings = rule("replan_min_savings_miles", 75), windowDays = rule("planning_window_days", 7), staleDays = rule("stale_open_load_days", 14);
    const wGap = rule("chain_weight_gap", 30), wLbt = rule("chain_weight_past_lbt", 25), wAl = rule("chain_weight_alabama", -20), wMendez = rule("chain_weight_mendez_late", -15);
    const wSouthFl = rule("chain_weight_tn_south_fl", -15), revFloor = rule("chain_rev_floor_per_mile", 2), dhPenalty = rule("chain_deadhead_penalty_per_10mi", 1);
    // Fleets: drivers in a flatbed fleet only run flatbed freight (loads picking up at a flatbed place, e.g.
    // Hosford, FL) and van drivers never do. Both lists are rules (fleet.flatbed_names / fleet.flatbed_pickups).
    const ruleText = (k: string) => String(rulesRows?.find((r) => r.key === k)?.value_text ?? "");
    const flatFleets = new Set(ruleText("fleet.flatbed_names").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
    const flatPickups = new Set(ruleText("fleet.flatbed_pickups").split(";").map((x) => x.trim().toLowerCase()).filter(Boolean));
    const isFlatLoad = (city?: string | null, st?: string | null) => !!city && flatPickups.has(`${city}, ${st ?? ""}`.trim().toLowerCase());
    const maxIdle = rule("planning.max_idle_hours", 6), minDriveForReload = rule("planning.min_drive_hours_for_reload", 3);
    const resetH = rule("planning.reset_hours", 10), wIdle = rule("chain_weight_idle_per_hour", -2);
    const minDriveStrong = rule("planning.min_drive_hours_strong_market", 1), strongRadius = rule("planning.strong_market_radius_miles", 75);
    const strongMinLoads = rule("planning.strong_market_min_loads", 3);
    const now = Date.now();

    const { data: drivers, error: dErr } = await admin.from("dispatch_driver_capacity_v").select("*").order("rank_order");
    if (dErr) throw dErr;
    const { data: loadsRaw, error: lErr } = await admin.from(includeCapLog ? "dispatch_load_facts_all_v" : "dispatch_load_facts_v").select("*").is("picked_up_at", null);
    if (lErr) throw lErr;
    // Today's Samsara clocks per truck (drive / shift remaining), for the same-day utilization rule.
    const { data: hosRows } = await admin.from("unit_hos_status").select("unit_id, drive_remaining_minutes, shift_remaining_minutes");
    const hosByUnit = new Map((hosRows ?? []).map((h: any) => [h.unit_id, h]));
    const { data: pressure } = await admin.from("dispatch_market_pressure_v").select("market, day, gap, is_watch");
    const { data: markets } = await admin.from("dispatch_markets").select("name, city, state, lat, lng");

    const marketOf = (city?: string | null, st?: string | null) =>
      markets?.find((m) => m.city.toLowerCase() === (city ?? "").toLowerCase() && m.state.toUpperCase() === (st ?? "").toUpperCase())?.name ?? null;
    const gapKey = new Set((pressure ?? []).filter((r) => r.gap > 0 && r.is_watch).map((r) => `${r.market}|${r.day}`));
    const louisvilleShort = (pressure ?? []).some((r) => r.market === "Louisville" && r.gap > 0);

    type Load = any;
    const loads: Load[] = (loadsRaw ?? []).filter((l: any) => {
      const p = ts(l.pickup_at);
      return p !== null && p < now + windowDays * 24 * HOUR && p >= now - staleDays * 24 * HOUR && l.pickup_lat !== null && l.pickup_lng !== null;
    });
    const taken = new Set<string>();
    const lastBy = (a: Load) => ts(a.delivery_window_end) ?? ts(a.delivery_at) ?? 0;

    // Is a point a strong shipping market at time `at`? Near a watched market short on trucks that day, or enough open
    // (unassigned) freight picking up nearby in the next 24 h. Returns the reason, or null.
    const strongMarket = (plat: number, plng: number, at: number): string | null => {
      const day = etDay(Math.max(at, now));
      for (const m of markets ?? []) {
        if (m.lat === null || m.lng === null) continue;
        if (hav(plat, plng, Number(m.lat), Number(m.lng)) * roadFactor <= strongRadius && gapKey.has(`${m.name}|${day}`)) return `${m.name} is short on trucks`;
      }
      let n = 0;
      for (const c of loads) {
        if (taken.has(c.load_number) || c.driver_id || c.is_caplog) continue;
        const p = ts(c.pickup_window_end) ?? ts(c.pickup_at);
        if (p === null || p < at || p > at + 24 * HOUR) continue;
        if (hav(plat, plng, Number(c.pickup_lat), Number(c.pickup_lng)) * roadFactor <= strongRadius) n++;
      }
      return n >= strongMinLoads ? `${n} open loads within ${strongRadius} mi` : null;
    };
    // "Done for the day" cutoff for a driver empty at (lat, lng, t): lower in a strong market.
    const dayCutoff = (plat: number, plng: number, at: number) => (strongMarket(plat, plng, at) ? minDriveStrong : minDriveForReload);

    // A chain a planner already accepted (still waiting to be acted on in Alvys) is spoken for: its loads
    // and its driver stay out of the next run so the same load is never offered twice.
    const { data: acceptedProps } = await admin.from("chain_proposals").select("id, driver_id").eq("status", "accepted");
    const acceptedDrivers = new Set((acceptedProps ?? []).map((p: any) => p.driver_id).filter(Boolean));
    const acceptedIds = (acceptedProps ?? []).map((p: any) => p.id);
    const proposals: any[] = [];
    const earlyAsks = new Map<string, any>(); // load_number -> { load, driver, readyAt, plannedAt }
    // A shipper won't load in the middle of the night: a ready time between 8 PM and 6 AM ET is moved to 6 AM.
    const shipperReady = (ms: number) => {
      const h = etHour(ms);
      if (h >= 6 && h < 20) return ms;
      const toSix = ((6 - h + 24) % 24) * HOUR - (ms % HOUR); // to the next 6:00 ET (whole-hour zones)
      return ms + toSix;
    };
    const askEarly = (load: any, driverName: string, readyAt0: number, plannedAt: number) => {
      const readyAt = shipperReady(readyAt0);
      if (!load || load.is_caplog || /crossville/i.test(String(load.pickup_city ?? "")) || plannedAt - readyAt < 2 * HOUR) return;
      const had = earlyAsks.get(load.load_number);
      if (!had || readyAt < had.readyAt) earlyAsks.set(load.load_number, { load, driverName, readyAt, plannedAt }); // earliest driver wins
    };
    const taken0 = new Set<string>();
    if (acceptedIds.length) {
      const { data: acceptedLegs } = await admin.from("chain_proposal_legs").select("load_number").in("proposal_id", acceptedIds);
      for (const l of acceptedLegs ?? []) taken0.add(l.load_number);
    }
    for (const n of taken0) taken.add(n);
    const eligibleDrivers = (drivers ?? []).filter((d: any) => ["Flex", "Normal", "Tight"].includes(d.tier) && Number(d.hours_at_empty) > 0 && d.empty_lat !== null && !d.on_home_time && !acceptedDrivers.has(d.driver_id));

    for (const d of eligibleDrivers) {
      let lat = Number(d.empty_lat), lng = Number(d.empty_lng);
      let t = Math.max(ts(d.empty_time) ?? now, now);
      let hoursLeft = Number(d.hours_at_empty);
      let milesLeft = Number(d.usable_miles);
      let emptyPoint: string = d.empty_point;
      const driverFlat = flatFleets.has(String(d.fleet_name ?? "").trim().toLowerCase());
      // Daily clock at the empty point: today's drive/shift left minus the drive to get empty; a full reset if the driver
      // won't be empty until after a 10-hour break anyway. Unknown clock = treated as a full day (flagged in the why).
      const hos: any = hosByUnit.get(d.unit_id);
      const toEmptyH = Number(d.miles_to_empty ?? 0) / speed;
      let driveToday = hos ? Math.max(0, Number(hos.drive_remaining_minutes) / 60 - toEmptyH) : 11;
      let shiftToday = hos ? Math.max(0, Number(hos.shift_remaining_minutes) / 60 - toEmptyH) : 14;
      if (hos && (ts(d.empty_time) ?? now) - now >= (toEmptyH + resetH) * HOUR) { driveToday = 11; shiftToday = 14; }
      let skippedLater: any = null; // the best reload we refused because it would idle a driver who still had hours

      // Loads this driver already holds that haven't been picked up (their next planned moves): start after the last one.
      // (The driver's CURRENT load is already folded into their empty point/time, so it isn't counted again.)
      const mine = loads.filter((l: Load) => l.driver_id === d.driver_id);
      for (const o of mine) taken.add(o.load_number);
      const own = mine.filter((l: Load) => l.load_number !== d.load_number).sort((a: Load, b: Load) => lastBy(a) - lastBy(b));
      const lastOwn = own[own.length - 1];

      // The wait before the driver's NEXT already-planned load: if they still have hours today and that pickup is more than
      // `maxIdle` hours away, look for a fill load that picks up near the empty point, delivers, and still makes the planned
      // pickup. None found -> the gap says "source a load" for that window.
      let fillLeg: any = null, waitNote = "";
      const firstOwn = own[0];
      if (firstOwn && firstOwn.pickup_lat !== null) {
        const oBegin = ts(firstOwn.pickup_window_begin) ?? ts(firstOwn.pickup_at);
        const oEnd = ts(firstOwn.pickup_window_end) ?? ts(firstOwn.pickup_at) ?? oBegin;
        const dhOwn = hav(lat, lng, Number(firstOwn.pickup_lat), Number(firstOwn.pickup_lng)) * roadFactor;
        const waitH = oBegin !== null ? (oBegin - t) / HOUR - dhOwn / speed : 0;
        const cutoff0 = dayCutoff(lat, lng, t);
        const limited = driveToday < cutoff0 || shiftToday < cutoff0;
        if (oBegin !== null && waitH > (limited ? resetH + maxIdle : maxIdle)) {
          let bestFill: any = null;
          for (const c of loads) {
            if (taken.has(c.load_number) || c.is_caplog || c.driver_id === d.driver_id) continue;
            if (isFlatLoad(c.pickup_city, c.pickup_state) !== driverFlat) continue;
            if (c.driver_id && c.status === "Dispatched") continue; // don't pull a told driver's load for a fill
            if (c.delivery_lat === null || c.delivery_lng === null) continue;
            const dh = hav(lat, lng, Number(c.pickup_lat), Number(c.pickup_lng)) * roadFactor;
            if (dh > maxDeadhead) continue;
            const loaded = num(c.loaded_miles) && Number(c.loaded_miles) > 0 ? Number(c.loaded_miles)
              : hav(Number(c.pickup_lat), Number(c.pickup_lng), Number(c.delivery_lat), Number(c.delivery_lng)) * roadFactor;
            const cBegin = ts(c.pickup_window_begin) ?? ts(c.pickup_at)!, cEnd = ts(c.pickup_window_end) ?? ts(c.pickup_at)!;
            const start = Math.max(t + (dh / speed) * HOUR, cBegin);
            if (start > cEnd || (start - t) / HOUR - dh / speed > maxIdle) continue;
            const deliverAt = start + (loaded / speed) * HOUR;
            const deadline = ts(c.delivery_window_end) ?? ts(c.delivery_at);
            if (deadline !== null && deliverAt > deadline) continue;
            const dhBack = hav(Number(c.delivery_lat), Number(c.delivery_lng), Number(firstOwn.pickup_lat), Number(firstOwn.pickup_lng)) * roadFactor;
            if (dhBack > maxDeadhead || deliverAt + (dhBack / speed) * HOUR > (oEnd ?? oBegin)) continue;
            if (dh + loaded + dhBack > milesLeft) continue;
            const revenue = num(c.customer_rate_amount) ?? num(c.linehaul_amount) ?? 0;
            const score = revenue / 100 - ((dh + dhBack) / 10) * dhPenalty;
            if (!bestFill || score > bestFill.score) bestFill = { c, dh, loaded, dhBack, deliverAt, revenue, score };
          }
          if (bestFill) {
            const c = bestFill.c, total = bestFill.dh + bestFill.loaded;
            taken.add(c.load_number);
            hoursLeft -= (total + bestFill.dhBack) / speed; milesLeft -= total + bestFill.dhBack;
            fillLeg = {
              load_number: c.load_number, customer_name: c.customer_name, pickup_city: c.pickup_city, pickup_state: c.pickup_state, pickup_at: c.pickup_at,
              delivery_city: c.delivery_city, delivery_state: c.delivery_state, delivery_at: new Date(bestFill.deliverAt).toISOString(),
              deadhead_miles: Math.round(bestFill.dh), loaded_miles: Math.round(bestFill.loaded), revenue: Math.round(bestFill.revenue),
              score: Math.round(bestFill.score), load_status: c.status, replan_from_driver: null, hours_left: Math.round(hoursLeft * 10) / 10, is_connector: false,
              why: `fills a ${Math.round(waitH)}h wait before planned load ${firstOwn.load_number} (pickup ${etLabel(oBegin)}) · back with ${Math.round(bestFill.dhBack)} mi deadhead · ${Math.round(bestFill.dh)} mi deadhead`,
            };
          } else {
            askEarly(firstOwn, d.driver_name, t + (dhOwn / speed) * HOUR, oBegin);
            waitNote = `Idle ~${Math.round(waitH)}h at ${emptyPoint} before planned load ${firstOwn.load_number} (pickup ${etLabel(oBegin)}) with ${Math.round(driveToday * 10) / 10}h drive left that day -- source a load that gets back in time. `;
          }
        }
      }

      if (lastOwn && lastOwn.delivery_lat !== null) {
        const used = (num(lastOwn.trip_empty_miles) ?? 0) + (num(lastOwn.loaded_miles) ?? 0);
        lat = Number(lastOwn.delivery_lat); lng = Number(lastOwn.delivery_lng);
        t = Math.max(t, lastBy(lastOwn));
        hoursLeft -= used / speed; milesLeft -= used;
        emptyPoint = `${lastOwn.delivery_city}, ${lastOwn.delivery_state} (after ${own.length} planned load${own.length === 1 ? "" : "s"})`;
      }
      if (hoursLeft <= 0 || milesLeft <= 0) continue;

      const legs: any[] = fillLeg ? [{ ...fillLeg, seq: 1 }] : [];
      let usedConnector = false;
      let wall = "No more fitting loads";
      while (legs.length < maxLegs) {
        let best: any = null;
        const cutoff = dayCutoff(lat, lng, t);
        for (const c of loads) {
          if (taken.has(c.load_number)) continue;
          if (isFlatLoad(c.pickup_city, c.pickup_state) !== driverFlat) continue; // flatbed freight <-> flatbed drivers only
          if (c.is_caplog && (legs.length === 0 || usedConnector)) continue; // CapLog freight only connects CLG loads, once per chain
          const dh = hav(lat, lng, Number(c.pickup_lat), Number(c.pickup_lng)) * roadFactor;
          if (dh > maxDeadhead) continue;
          const hasDel = c.delivery_lat !== null && c.delivery_lng !== null;
          const loaded = num(c.loaded_miles) && Number(c.loaded_miles) > 0 ? Number(c.loaded_miles)
            : hasDel ? hav(Number(c.pickup_lat), Number(c.pickup_lng), Number(c.delivery_lat), Number(c.delivery_lng)) * roadFactor : null;
          if (loaded === null) continue;
          // Dispatched loads belong to another driver: only re-plan for a real deadhead saving (driver must be called).
          let replanFrom: string | null = null;
          if (c.driver_id && c.driver_id !== d.driver_id) {
            const incumbent = num(c.trip_empty_miles);
            if (c.status === "Dispatched") {
              if (incumbent === null || dh > incumbent - savings) continue;
            } else if (incumbent !== null && dh > incumbent - savings) continue;
            replanFrom = c.driver_name ?? "another driver";
          }
          const total = dh + loaded;
          if (total > milesLeft) continue;
          const arrive = t + (dh / speed) * HOUR;
          const pBegin = ts(c.pickup_window_begin) ?? ts(c.pickup_at)!;
          const pEnd = ts(c.pickup_window_end) ?? ts(c.pickup_at)!;
          const start = Math.max(arrive, pBegin);
          if (start > pEnd) continue; // can't make the SET pickup time -- times are never changed
          // Same-day utilization: how long the truck sits between being empty and the pickup starting.
          const idleH = Math.max(0, (start - t) / HOUR - dh / speed);
          const limitedToday = driveToday < cutoff || shiftToday < cutoff;
          const maxWait = limitedToday ? resetH + maxIdle : maxIdle;
          if (idleH > maxWait) {
            if (!skippedLater || start < skippedLater.start) skippedLater = { start, load: c.load_number, city: c.pickup_city, st: c.pickup_state, idleH, c, arrive, mineOrOpen: !c.driver_id || c.driver_id === d.driver_id };
            continue;
          }
          const deliverAt = start + (loaded / speed) * HOUR;
          const deadline = ts(c.delivery_window_end) ?? ts(c.delivery_at);
          if (deadline !== null && deliverAt > deadline) continue;

          const revenue = num(c.customer_rate_amount) ?? num(c.linehaul_amount) ?? 0;
          const rpm = total > 0 ? revenue / total : 0;
          let score = 0; const why: string[] = [];
          const mkt = marketOf(c.pickup_city, c.pickup_state);
          if (c.is_caplog) why.push("CapLog connecting load");
          if (!c.is_caplog && mkt && gapKey.has(`${mkt}|${etDay(Math.max(ts(c.pickup_at)!, now))}`)) { score += wGap; why.push(`fills a ${mkt} gap`); }
          if (!c.is_caplog && (ts(c.lbt) ?? Infinity) < now) { score += wLbt; why.push("past original LBT"); }
          const revPts = Math.max(0, Math.floor((rpm - revFloor) / 0.5)) * 10;
          if (revPts > 0) { score += revPts; why.push(`$${rpm.toFixed(2)}/mi`); }
          const dhPts = (dh / 10) * dhPenalty; score -= dhPts;
          if (idleH >= 1) { score += idleH * wIdle; why.push(`waits ${Math.round(idleH)}h`); }
          if (c.delivery_state === "AL") { score += wAl; why.push("delivers in Alabama"); }
          if (/mendez|ajc/i.test(c.customer_name ?? "")) { const h = etHour(deliverAt); if (h < 8 || h >= 14) { score += wMendez; why.push("Mendez/AJC late-fee risk"); } }
          if (louisvilleShort && c.pickup_state === "TN" && c.delivery_state === "FL" && Number(c.delivery_lat) < 28.5) { score += wSouthFl; why.push("TN to South FL while Louisville is short"); }
          if (replanFrom) why.push(`re-plan from ${replanFrom}${c.status === "Dispatched" ? " (already dispatched -- call the driver)" : ""}`);
          why.push(`${Math.round(dh)} mi deadhead`);
          if (!best || score > best.score) best = { c, dh, loaded, total, deliverAt, revenue, score, why, replanFrom, idleH };
        }
        if (!best) break;
        taken.add(best.c.load_number);
        if (best.c.is_caplog) usedConnector = true;
        hoursLeft -= best.total / speed; milesLeft -= best.total;
        // Advance the daily clock: a wait of a full reset restores the day; driving uses it up, rolling into the next day
        // (after a reset) on a long haul.
        if (best.idleH >= resetH) { driveToday = 11; shiftToday = 14; }
        let driveH = best.total / speed;
        while (driveH > driveToday) { driveH -= driveToday; driveToday = 11; shiftToday = 14; }
        driveToday -= driveH; shiftToday = Math.max(0, shiftToday - driveH - best.idleH - 1); // ~1h on-duty for pickup/drop
        skippedLater = null;
        t = best.deliverAt;
        lat = best.c.delivery_lat !== null ? Number(best.c.delivery_lat) : Number(best.c.pickup_lat);
        lng = best.c.delivery_lng !== null ? Number(best.c.delivery_lng) : Number(best.c.pickup_lng);
        legs.push({
          seq: legs.length + 1, load_number: best.c.load_number, customer_name: best.c.customer_name,
          pickup_city: best.c.pickup_city, pickup_state: best.c.pickup_state, pickup_at: best.c.pickup_at,
          delivery_city: best.c.delivery_city, delivery_state: best.c.delivery_state, delivery_at: new Date(best.deliverAt).toISOString(),
          deadhead_miles: Math.round(best.dh), loaded_miles: Math.round(best.loaded), revenue: Math.round(best.revenue),
          score: Math.round(best.score), why: best.why.join(" · "), load_status: best.c.status,
          replan_from_driver: best.replanFrom, hours_left: Math.round(hoursLeft * 10) / 10,
          is_connector: !!best.c.is_caplog,
        });
        if (legs.length >= maxLegs) wall = "Chain length reached";
        if (milesLeft < 100) { wall = "Out of hours"; break; }
      }
      if (legs.length === 0 && d.tier === "Tight") continue; // Tight drivers with no local turn aren't worth a row

      const totalRev = legs.reduce((s, l) => s + (l.revenue ?? 0), 0);
      const totalMi = legs.reduce((s, l) => s + (l.deadhead_miles ?? 0) + (l.loaded_miles ?? 0), 0);
      const totalDh = legs.reduce((s, l) => s + (l.deadhead_miles ?? 0), 0);
      const last = legs[legs.length - 1];
      const endCity = last ? `${last.delivery_city ?? "?"}, ${last.delivery_state ?? ""}` : emptyPoint;
      const endsAt = last ? `${endCity} · ${etLabel(ts(last.delivery_at)!)}` : null;
      const fromPoint = legs.length === 0 ? emptyPoint : endCity;
      const laterNote = skippedLater ? ` Nearest open reload ${skippedLater.load} (${skippedLater.city ?? "?"}, ${skippedLater.st ?? ""}) isn't until ${etLabel(skippedLater.start)} -- ${Math.round(skippedLater.idleH)}h idle.` : "";
      const endStrong = strongMarket(lat, lng, t);
      const endCutoff = endStrong ? minDriveStrong : minDriveForReload;
      const todayNote = driveToday >= endCutoff && shiftToday >= endCutoff
        ? ` ${Math.round(driveToday * 10) / 10}h drive / ${Math.round(shiftToday * 10) / 10}h shift left that day${endStrong ? ` in a strong market (${endStrong})` : ""} -- source a load.` : "";
      const tailGap = (legs.length === 0 || (wall === "No more fitting loads" && (hoursLeft >= 15 || skippedLater)))
        ? `${fromPoint} → ? after ${etLabel(t)} (${Math.round(hoursLeft)} hrs left on cycle).${todayNote}${laterNote}`
        : "";
      const gapLane = (waitNote + tailGap).trim() || null;
      if (skippedLater && wall === "No more fitting loads") wall = "Would idle -- source a load";
      if (skippedLater && skippedLater.mineOrOpen && driveToday >= endCutoff && shiftToday >= endCutoff) askEarly(skippedLater.c, d.driver_name, skippedLater.arrive, skippedLater.start);
      proposals.push({
        p: {
          driver_id: d.driver_id, driver_name: d.driver_name, tier: d.tier, empty_point: d.empty_point, empty_time: d.empty_time,
          hours_at_empty: d.hours_at_empty, total_revenue: totalRev, total_miles: totalMi, total_deadhead: totalDh,
          rev_per_mile: totalMi > 0 ? Math.round((totalRev / totalMi) * 100) / 100 : null,
          ends_at: endsAt, gap_lane: gapLane, wall_reason: legs.length ? wall : "No fitting load",
        },
        legs,
      });
    }

    // ---- save: new run; earlier still-"proposed" chains are superseded, accepted/rejected ones are kept
    const loadsUsed = proposals.reduce((s, x) => s + x.legs.length, 0);
    const gapLanes = proposals.filter((x) => x.p.gap_lane).length;
    const { data: run, error: runErr } = await admin.from("chain_runs").insert({
      run_by: runBy, drivers_chained: proposals.filter((x) => x.legs.length > 0).length, loads_used: loadsUsed, gap_lanes: gapLanes,
      params: { speed, roadFactor, maxDeadhead, maxLegs, savings, includeCapLog, candidateLoads: loads.length, drivers: eligibleDrivers.length, maxIdle, minDriveForReload, minDriveStrong, strongRadius, strongMinLoads, resetH, wIdle },
    }).select("id").single();
    if (runErr) throw runErr;
    await admin.from("chain_proposals").update({ status: "superseded" }).eq("status", "proposed");
    if (proposals.length > 0) {
      const { data: inserted, error: pErr } = await admin.from("chain_proposals").insert(proposals.map((x) => ({ ...x.p, run_id: run.id }))).select("id, driver_id");
      if (pErr) throw pErr;
      const legRows: any[] = [];
      proposals.forEach((x, i) => x.legs.forEach((l: any) => legRows.push({ ...l, proposal_id: inserted![i].id })));
      if (legRows.length > 0) {
        const { error: legErr } = await admin.from("chain_proposal_legs").insert(legRows);
        if (legErr) throw legErr;
      }
    }
    // ---- early-ship asks -> Next moves (drafts for a person to send)
    let asksOpened = 0, asksClosed = 0;
    const asks = [...earlyAsks.values()];
    // Existing asks for these loads: refresh one that is still open; never reopen one a person already sent or dismissed.
    const { data: prior } = asks.length
      ? await admin.from("next_moves").select("id, dedupe_key, status").in("dedupe_key", asks.map((a) => `early:${a.load.load_number}`))
      : { data: [] as any[] };
    const priorBy = new Map((prior ?? []).map((m: any) => [m.dedupe_key, m]));
    for (const a of asks) {
      const L = a.load;
      const key = `early:${L.load_number}`;
      const was: any = priorBy.get(key);
      if (was && was.status !== "open") continue;
      const where = `${L.pickup_city ?? "?"}, ${L.pickup_state ?? ""}`.trim();
      const fields = {
        title: `Ask ${L.customer_name ?? "the customer"} if load ${L.load_number} can ship early`,
        why: `${a.driverName} can be at ${where} around ${etLabel(a.readyAt)} but the pickup is ${etLabel(a.plannedAt)} -- ${Math.round((a.plannedAt - a.readyAt) / HOUR)}h the truck would otherwise sit.`,
        subject: `Load ${L.load_number} -- can it ship early?`,
        body: `Hi ${L.customer_name ?? "team"},\n\nWe'll have a driver near ${where} from about ${etLabel(a.readyAt)} ET. Load ${L.load_number} is scheduled to pick up ${etLabel(a.plannedAt)} ET -- is there any chance it could ship earlier, any time after ${etLabel(a.readyAt)}? It would let us get it moving sooner and keep our truck from sitting.\n\nThanks for checking!`,
        related_driver: a.driverName, related_customer: L.customer_name ?? null, updated_by: "chains", updated_at: new Date().toISOString(),
      };
      const { error } = was
        ? await admin.from("next_moves").update(fields).eq("id", was.id)
        : await admin.from("next_moves").insert({ ...fields, dedupe_key: key, kind: "customer_update", audience: "customer", channel: "email", source: "rule", priority: 2, recipient_name: L.customer_name ?? null, status: "open" });
      if (error) throw error;
      if (!was) asksOpened++;
    }
    // Open asks this run no longer needs (driver chained, load moved or picked up) are closed.
    const { data: openAsks } = await admin.from("next_moves").select("id, dedupe_key").like("dedupe_key", "early:%").eq("status", "open");
    const stale = (openAsks ?? []).filter((m: any) => !earlyAsks.has(m.dedupe_key.slice(6))).map((m: any) => m.id);
    if (stale.length) {
      await admin.from("next_moves").update({ status: "done", closed_note: "No longer needed (latest chains run)", updated_by: "chains", updated_at: new Date().toISOString() }).in("id", stale);
      asksClosed = stale.length;
    }
    return json({ earlyShipAsksNew: asksOpened, earlyShipAsksOpen: asks.length, earlyShipAsksClosed: asksClosed, runId: run.id, driversChained: proposals.filter((x) => x.legs.length > 0).length, loadsUsed, gapLanes, candidateLoads: loads.length, includeCapLog, capLogCandidates: loads.filter((l: any) => l.is_caplog).length, capLogLegs: proposals.reduce((n, x) => n + x.legs.filter((l: any) => l.is_connector).length, 0) });
  } catch (err) {
    const message = err instanceof Error ? err.message : (err && typeof err === "object" && "message" in err) ? String((err as { message: unknown }).message) : JSON.stringify(err);
    return json({ error: message }, 500);
  }
});
