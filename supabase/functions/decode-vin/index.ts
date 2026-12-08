// Fleet Maintenance System — decode a VIN into year / make / model (free NHTSA vPIC API)
//
// Used by the unit "Edit details" form (Fill from VIN) and for one-off clean-ups of units that
// Alvys has no year/make/model for. Read-only: returns the decoded fields for a human to
// review; it never writes to the database. Any signed-in user may call it (default verify_jwt).
// Makes are normalised to the spelling CLG uses everywhere else (e.g. "VOLVO TRUCK" -> "Volvo").

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MAKE_CANON: [RegExp, string][] = [
  [/^volvo/i, "Volvo"], [/^freightliner/i, "Freightliner"], [/^hyundai/i, "Hyundai"], [/^mack/i, "Mack"],
  [/^peterbilt/i, "Peterbilt"], [/^kenworth/i, "Kenworth"], [/^international|^navistar/i, "International"],
  [/^western star/i, "Western Star"], [/^utility/i, "Utility"], [/^great dane/i, "Great Dane"],
  [/^wabash/i, "Wabash"], [/^fontaine/i, "Fontaine"], [/^stoughton/i, "Stoughton"], [/^benson/i, "Benson"],
];
const canonMake = (m: string) => {
  const t = (m || "").trim();
  for (const [re, name] of MAKE_CANON) if (re.test(t)) return name;
  return t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const { vin, vins } = await req.json();
    const list: string[] = (Array.isArray(vins) ? vins : [vin]).filter((v) => typeof v === "string").map((v) => v.trim().toUpperCase()).filter(Boolean).slice(0, 25);
    if (list.length === 0) return json({ error: "vin (or vins[]) is required" }, 400);

    const results = [];
    for (const v of list) {
      if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(v)) { results.push({ vin: v, error: "Not a valid 17-character VIN" }); continue; }
      const res = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${v}?format=json`);
      if (!res.ok) { results.push({ vin: v, error: `NHTSA returned ${res.status}` }); continue; }
      const r = (await res.json())?.Results?.[0] ?? {};
      results.push({
        vin: v,
        year: r.ModelYear ? Number(r.ModelYear) : null,
        make: r.Make ? canonMake(r.Make) : null,
        model: r.Model || null,
        series: r.Series || null,
        trim: r.Trim || null,
        bodyClass: r.BodyClass || null,
        vehicleType: r.VehicleType || null,
        // 0 = clean decode; other codes mean a partial/uncertain decode (text says why)
        errorCode: r.ErrorCode || null,
        errorText: r.ErrorText || null,
      });
    }
    return json({ results });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
