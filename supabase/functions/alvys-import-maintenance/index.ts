// Fleet Maintenance System — Alvys maintenance record import
//
// Pulls all maintenance records from Alvys and inserts any not already in
// our `work_orders` table as Closed (already-completed) work orders.
// Alvys's "Category" field is free text (e.g. "rfi tire replaced"), not
// our fixed wo_category enum, so this classifies it with a keyword
// heuristic.
//
// INSERT-ONLY by work_orders.alvys_maintenance_id -- deliberately not an
// upsert (2026-09-17). This now runs on a 15-minute pg_cron schedule
// (20260917020000_alvys_maintenance_sync_schedule.sql), same as
// samsara-sync, and an upsert would silently overwrite any manual
// correction made after import (category, cost, vendor, status, dates)
// back to Alvys's raw values on every run. Insert-only means a record
// already in our system is never touched again by this function, no
// matter how it's since been edited here -- only genuinely new Alvys
// records get pulled in.
//
// The one exception (2026-12-15): an already-imported work order with NO vendor gets the repair shop filled in if Alvys now
// names one -- never replacing a vendor that's set. Vendor names match ignoring case and extra spaces.
//
// Run alvys-sync-equipment FIRST so units already exist to attach to.
//
// Requires ALVYS_CLIENT_ID / ALVYS_CLIENT_SECRET secrets + service role.

import { createClient } from "npm:@supabase/supabase-js@2";

const ALVYS_TOKEN_URL = "https://auth.alvys.com/oauth/token";
const ALVYS_API_BASE = "https://integrations.alvys.com/api/p/v1.0";
const PAGE_SIZE = 200;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Not "Wheel End", "kingpin" is left off the list entirely -- a tractor's
// front-axle steering kingpin (suspension/steering) and a trailer's
// fifth-wheel kingpin (structural coupling) are two unrelated parts that
// share a name, so the word alone can't be auto-classified.
//
// A single Alvys invoice line often bundles more than one repair into one
// free-text description. Rather than force the whole line's cost into one
// category (or split it by estimated percentage, which isn't worth the
// complexity here), classifyCategory only auto-classifies when exactly
// one category's keywords match -- zero or multiple matches both fall to
// "General Repair" for a human to sort out. Note: was "battery" (not
// "batter"), which silently never matched "batteries" -- same substring
// bug, fixed here.
const CATEGORY_RULES: [string, string[]][] = [
  ["DOT Inspection", ["dot", "inspection", "inspec"]],
  ["Tires", ["tire", "tyre", "wheel alignment"]],
  ["Brakes", ["brake", "abs ", "air leak", "air brake"]],
  ["Suspension", ["suspension", "air ride", "shock absorber", "leaf spring"]],
  ["Transmission", ["transmission", "clutch", "gearbox"]],
  ["Electrical", ["electrical", "batter", "alternator", "wiring", "abs light", "light", "inverter", "invertor", "stalk switch"]],
  ["Body / Structural", [
    "trailer", "mudflap", "mud flap", "bracket", "door", "bumper", "fender", "body",
    "hood", "mirror", "windshield", "crossmember", "floorboard", "floor damage", "roof",
    "5th wheel", "fifth wheel", "tandem", "landing gear", "wall damage",
  ]],
  ["PM / Oil", ["pm ", "pm,", "oil", "service", "lube", "grease", "a-service", "b-service", "regen"]],
  ["Engine", ["engine", "turbo", "injector", "compressor", "governor", "air system", "coolant", "exhaust", "fuel contamination", "timing chain"]],
  ["Emissions / Aftertreatment", ["dpf", "derate", "nox", "def quality", "delete def", "def "]],
  ["AC / HVAC", ["a/c", "air condition", "hvac", "blower motor", "heater core"]],
  ["Detailing / Cleaning", ["detail", "wash", "cleaning"]],
  ["Tow", ["tow"]],
  ["Additives / Fluids", ["additive"]],
];

function classifyCategory(text: string): string {
  const t = (text || "").toLowerCase();
  const matches = CATEGORY_RULES.filter(([, keywords]) => keywords.some((k) => t.includes(k)));
  return matches.length === 1 ? matches[0][0] : "General Repair";
}

async function getAlvysToken(): Promise<string> {
  const clientId = Deno.env.get("ALVYS_CLIENT_ID");
  const clientSecret = Deno.env.get("ALVYS_CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("ALVYS_CLIENT_ID / ALVYS_CLIENT_SECRET not set");
  const res = await fetch(ALVYS_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, audience: "https://api.alvys.com/public/", grant_type: "client_credentials" }),
  });
  if (!res.ok) throw new Error(`Alvys token request failed (${res.status}): ${await res.text()}`);
  return (await res.json()).access_token;
}

async function fetchAllMaintenance(token: string) {
  const items: any[] = [];
  let page = 0; // Alvys' Page parameter is 0-indexed
  const dateRange = {
    Start: new Date(Date.now() - 5 * 365 * 24 * 3600 * 1000).toISOString(),
    End: new Date().toISOString(),
  };
  while (true) {
    const res = await fetch(`${ALVYS_API_BASE}/maintenance/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ Page: page, PageSize: PAGE_SIZE, DateRange: dateRange }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`maintenance/search page ${page} failed (${res.status}): ${text}`);
    let json: any;
    try { json = JSON.parse(text); } catch { throw new Error(`maintenance/search page ${page} returned non-JSON: ${text.slice(0, 500)}`); }
    if (typeof json.Total !== "number" || !Array.isArray(json.Items)) {
      throw new Error(`maintenance/search page ${page} unexpected shape: ${text.slice(0, 500)}`);
    }
    items.push(...json.Items);
    if (items.length >= json.Total || json.Items.length === 0) break;
    page += 1;
  }
  return items;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// PostgREST caps an unbounded select at a default row limit (1000) --
// with well over 1000 work_orders now carrying an alvys_maintenance_id,
// a plain .select() here silently truncated the existing-id set, so
// already-imported records looked "new" and collided with the unique
// constraint on insert. Page through explicitly so this always sees
// every existing id, however many there are.
// Also returns which already-imported work orders still have NO vendor (alvys id -> work order id), so a repair shop added in
// Alvys after the first import can be filled in (see "fill in vendors" below) without touching anything a person has set.
async function fetchAllExistingMaintenanceIds(supabase: ReturnType<typeof createClient>): Promise<{ ids: Set<string>; noVendor: Map<string, string> }> {
  const ids = new Set<string>();
  const noVendor = new Map<string, string>();
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from("work_orders")
      .select("id, alvys_maintenance_id, vendor_id")
      .not("alvys_maintenance_id", "is", null)
      .order("id")
      .range(from, from + pageSize - 1);
    if (error) throw error;
    for (const row of data as any[]) {
      ids.add(row.alvys_maintenance_id);
      if (!row.vendor_id) noVendor.set(row.alvys_maintenance_id, row.id);
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return { ids, noVendor };
}

// Vendor names are matched ignoring case and extra spaces ("loves   " is "loves"), so a stray space in Alvys doesn't create a
// second vendor and split that shop's spend.
const vendorKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const cleanName = (name: string) => name.trim().replace(/\s+/g, " ");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const token = await getAlvysToken();
    const rawRecords = await fetchAllMaintenance(token);

    // Alvys's paged results can include the same record twice if new
    // records are added in Alvys while this is still paging through
    // (page boundaries shift mid-fetch) -- de-dupe by Id so a single run
    // never tries to insert the same alvys_maintenance_id twice in one
    // batch, which the unique constraint correctly rejects.
    const allRecords = [...new Map(rawRecords.map((r) => [r.Id, r])).values()];

    // Insert-only: skip anything already pulled in on a previous run (see
    // header comment) so this is safe to run unattended on a schedule.
    const { ids: existingIds, noVendor } = await fetchAllExistingMaintenanceIds(supabase);
    const records = allRecords.filter((r) => !existingIds.has(r.Id));
    // Already-imported records that have no vendor here but now name a repair shop in Alvys.
    const vendorFills = allRecords.filter((r) => noVendor.has(r.Id) && r.RepairShop?.Name?.trim());

    // Resolve units: match by alvys_asset_id first, fall back to number.
    const { data: units, error: unitsErr } = await supabase.from("units").select("id, number, alvys_asset_id");
    if (unitsErr) throw unitsErr;
    const unitByAssetId = new Map(units.filter((u: any) => u.alvys_asset_id).map((u: any) => [u.alvys_asset_id, u.id]));
    const unitByNumber = new Map(units.map((u: any) => [u.number.toLowerCase(), u.id]));

    // Any assets referenced by maintenance records but not yet in our units
    // table (equipment sync wasn't run, or this asset isn't in trucks/trailers
    // search results) — create bare records for them so the work order has
    // somewhere to attach.
    const missingUnits = new Map<string, { number: string; type: string }>();
    for (const r of records) {
      const asset = r.RelatedAsset;
      if (!asset?.AssetNumber) continue;
      const resolved = unitByAssetId.get(asset.AssetId) ?? unitByNumber.get(asset.AssetNumber.toLowerCase());
      if (!resolved && !missingUnits.has(asset.AssetNumber.toLowerCase())) {
        missingUnits.set(asset.AssetNumber.toLowerCase(), {
          number: asset.AssetNumber,
          type: asset.AssetType === "Trailer" ? "Trailer" : "Truck",
        });
      }
    }
    if (missingUnits.size > 0) {
      const { data: created, error: createErr } = await supabase
        .from("units").insert(Array.from(missingUnits.values())).select("id, number");
      if (createErr) throw createErr;
      created.forEach((u: any) => unitByNumber.set(u.number.toLowerCase(), u.id));
    }

    // Resolve vendors (RepairShop.Name), for new records and for the vendor fill-ins.
    const { data: existingVendors, error: vendorsErr } = await supabase.from("vendors").select("id, name");
    if (vendorsErr) throw vendorsErr;
    const vendorByName = new Map<string, string>();
    for (const v of existingVendors as any[]) if (!vendorByName.has(vendorKey(v.name))) vendorByName.set(vendorKey(v.name), v.id);
    const missingVendorNames = [...new Map([...records, ...vendorFills]
      .map((r) => r.RepairShop?.Name).filter((n) => n && n.trim()).map((n: string) => [vendorKey(n), cleanName(n)] as [string, string])).entries()]
      .filter(([k]) => !vendorByName.has(k)).map(([, name]) => name);
    if (missingVendorNames.length > 0) {
      const { data: createdVendors, error: createVendorErr } = await supabase
        .from("vendors").insert(missingVendorNames.map((name) => ({ name }))).select("id, name");
      if (createVendorErr) throw createVendorErr;
      createdVendors.forEach((v: any) => vendorByName.set(vendorKey(v.name), v.id));
    }

    // Build work_order rows.
    const rows = records
      .filter((r) => r.RelatedAsset?.AssetNumber)
      .map((r) => {
        const unitId = unitByAssetId.get(r.RelatedAsset.AssetId) ?? unitByNumber.get(r.RelatedAsset.AssetNumber.toLowerCase());
        const categoryText = r.Category?.Name || r.Description || "";
        return {
          unit_id: unitId,
          vendor_id: r.RepairShop?.Name?.trim() ? vendorByName.get(vendorKey(r.RepairShop.Name)) ?? null : null,
          category: classifyCategory(categoryText),
          description: categoryText || r.Comments || null,
          cost: r.Amount?.Amount ?? 0,
          status: "Closed",
          // r.Date is the real service date -- confirmed via a live probe
          // (alvys-explore-maintenance-dates, 2026-10-30) to track the
          // vendor's actual invoice date within a day, every time. r.CreatedAt
          // (used here previously) is just when the record was typed into
          // Alvys, which can lag the real service date by weeks if someone
          // batches their data entry -- confirmed on a real invoice (230017,
          // serviced 07/14, invoiced 07/15, not entered into Alvys until
          // 08/07). Falls back to CreatedAt only if Date is ever missing.
          date_opened: (r.Date || r.CreatedAt || new Date().toISOString()).slice(0, 10),
          date_closed: (r.Date || r.CreatedAt || new Date().toISOString()).slice(0, 10),
          invoice_ref: r.Reference || null,
          po_number: r.PO || null,
          source: "manual",
          alvys_maintenance_id: r.Id,
        };
      })
      .filter((r) => r.unit_id);

    let inserted = 0;
    for (const batch of chunk(rows, 500)) {
      const { error: insertErr } = await supabase.from("work_orders").insert(batch);
      if (insertErr) throw insertErr;
      inserted += batch.length;
    }

    // Fill in vendors: only on work orders that still have none (vendor_id is null is re-checked in the update itself), so a
    // vendor a person set here is never replaced.
    let vendorsFilled = 0;
    for (const batch of chunk(vendorFills, 20)) {
      const results = await Promise.all(batch.map((r) => {
        const vendorId = vendorByName.get(vendorKey(r.RepairShop.Name));
        if (!vendorId) return Promise.resolve({ data: [], error: null });
        return supabase.from("work_orders").update({ vendor_id: vendorId })
          .eq("id", noVendor.get(r.Id)!).is("vendor_id", null).select("id");
      }));
      for (const { data, error: fillErr } of results as any[]) {
        if (fillErr) throw fillErr;
        vendorsFilled += data?.length ?? 0;
      }
    }

    return new Response(JSON.stringify({
      recordsFoundInAlvys: allRecords.length,
      vendorsFilledOnExisting: vendorsFilled,
      alreadyImported: allRecords.length - records.length,
      newRecordsThisRun: records.length,
      unitsCreatedForOrphans: missingUnits.size,
      vendorsCreated: missingVendorNames.length,
      workOrdersInserted: inserted,
      skippedNoAsset: records.length - rows.length,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (err) {
    const message = err instanceof Error
      ? err.message
      : (err && typeof err === "object" && "message" in err)
        ? String((err as { message: unknown }).message)
        : JSON.stringify(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
