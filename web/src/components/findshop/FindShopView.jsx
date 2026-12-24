import { useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { Alert, Button, Field, Input, Page, PageHeader, Select } from "../../ds";
import { supabase } from "../../lib/supabaseClient";
import { CATEGORIES } from "../../lib/categories";
import { locateBreakdown } from "../../hooks/useBreakdownLocation";
import FindShopPanel from "../shared/FindShopPanel";

// Fleet -> Find a shop: the breakdown call, in the order dispatch asks it.
//   1. Where is the breakdown?  (address, town, exit / truck stop, or a map pin -- or blank = the truck's GPS)
//   2. What is the unit number?
//   3. What is the problem?     (+ can the truck move)
// Then the same ranked list as the unit page's Find a shop (CLG's own approved shops, advice only; Choose records the
// pick and can open a work order). Nothing is sent to a shop.
const step = { fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 15, color: "var(--clg-navy)", marginBottom: 6 };
const card = { background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "16px 18px", marginBottom: 14 };

// Plain-language problems -> work order categories.
const PROBLEMS = [
  ["Tires", "Flat / blown tire, wheel or lug problem"],
  ["Brakes", "Brakes, ABS, air brake problem"],
  ["Engine", "Engine won't start, losing power, overheating, oil / coolant leak"],
  ["Emissions / Aftertreatment", "DEF / DPF / regen, check-engine derate"],
  ["Electrical", "Lights, wiring, alternator, gauges"],
  ["Batteries", "Dead batteries / needs a jump"],
  ["Transmission", "Transmission, clutch, won't shift"],
  ["Suspension", "Air bags, springs, air lines, suspension"],
  ["AC / HVAC", "A/C or heat out"],
  ["Body / Structural", "Body damage, mirror, door, fifth wheel"],
  ["Tow", "Needs a tow"],
  ["General Repair", "Something else / not sure"],
].filter(([c]) => CATEGORIES.includes(c));

export default function FindShopView() {
  const [where, setWhere] = useState("");
  const [unitNumber, setUnitNumber] = useState("");
  const [unit, setUnit] = useState(null);
  const [unitErr, setUnitErr] = useState(null);
  const [problem, setProblem] = useState("");
  const [canMove, setCanMove] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [search, setSearch] = useState(null); // { unit, category, canMove, location, label, key }

  const lookupUnit = async (n = unitNumber) => {
    const num = String(n).trim();
    setUnit(null); setUnitErr(null);
    if (!num) return null;
    const { data } = await supabase.from("units")
      .select("id, number, type, driver_name, current_location, current_lat, current_lng, can_move_load, samsara_synced_at")
      .ilike("number", num).limit(1).maybeSingle();
    if (!data) { setUnitErr(`No unit ${num} on file.`); return null; }
    setUnit(data);
    if (canMove === "" && data.can_move_load === false) setCanMove("no");
    return data;
  };

  const go = async () => {
    setBusy(true); setErr(null); setSearch(null);
    const u = unit?.number?.toLowerCase() === unitNumber.trim().toLowerCase() ? unit : await lookupUnit();
    if (!u) { setBusy(false); setErr(unitNumber.trim() ? null : "Enter the unit number."); return; }
    if (!problem) { setBusy(false); setErr("Pick what the problem is."); return; }
    let location = "", label = null;
    if (where.trim()) {
      const loc = await locateBreakdown(where);
      if (loc.error) { setBusy(false); setErr(loc.error); return; }
      location = `${Number(loc.lat).toFixed(5)}, ${Number(loc.lng).toFixed(5)}`;
      label = loc.label;
    } else if (u.current_lat == null) {
      setBusy(false); setErr(`Unit ${u.number} has no GPS position -- type where the truck is.`); return;
    }
    setBusy(false);
    setSearch({ unit: u, category: problem, canMove: canMove === "" ? undefined : canMove === "yes", location, label, key: Date.now() });
  };

  return (
    <Page maxWidth={900}>
      <PageHeader eyebrow="Fleet" title="Find a shop" lede="For a breakdown: where the truck is, which truck, and what's wrong. Ranks our own approved shops nearby by distance and how they've done for us. Nothing is sent to a shop." />

      <div style={card}>
        <div style={step}>1. Where is the breakdown?</div>
        <Field help="Street address, town, highway exit or truck stop (e.g. &quot;I-75 exit 285 Alachua FL&quot;), or paste a map pin (lat, lng). Leave blank to use the truck's GPS.">
          <Input value={where} onChange={(e) => setWhere(e.target.value)} placeholder="e.g. Pilot, Lake City FL" />
        </Field>
      </div>

      <div style={card}>
        <div style={step}>2. What is the unit number?</div>
        <Field>
          <Input value={unitNumber} onChange={(e) => { setUnitNumber(e.target.value); setUnit(null); setUnitErr(null); }} onBlur={() => lookupUnit()} placeholder="e.g. 3313" style={{ maxWidth: 200 }} />
        </Field>
        {unitErr && <div style={{ fontSize: 12.5, color: "var(--clg-scarlet)", marginTop: 4 }}>{unitErr}</div>}
        {unit && (
          <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginTop: 6, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <MapPin size={13} />
            {[unit.type, unit.driver_name, unit.current_location ? `GPS: ${unit.current_location}` : "no GPS position"].filter(Boolean).join(" · ")}
          </div>
        )}
      </div>

      <div style={card}>
        <div style={step}>3. What is the problem?</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
          <Field label="Problem">
            <Select value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="Pick one"
              options={PROBLEMS.map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Can the truck move?">
            <Select value={canMove} onChange={(e) => setCanMove(e.target.value)} placeholder="Not sure"
              options={[{ value: "yes", label: "Yes — can drive to a shop" }, { value: "no", label: "No — needs tow / mobile service" }]} />
          </Field>
        </div>
      </div>

      {err && <Alert tone="critical" style={{ marginBottom: 14 }}>{err}</Alert>}
      <Button onClick={go} disabled={busy} style={{ marginBottom: 18 }}>
        {busy ? <Loader2 size={14} className="spin" /> : "Find shops"}
      </Button>

      {search && (
        <FindShopPanel key={search.key} unit={search.unit} defaultCategory={search.category} defaultCanMove={search.canMove}
          initialLocation={search.location} locationLabel={search.label} autoRun />
      )}
    </Page>
  );
}
