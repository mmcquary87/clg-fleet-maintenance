import { Fragment, useEffect, useState } from "react";
import { UserPlus, Loader2, CheckCircle2, Trash2, UserX, UserCheck } from "lucide-react";
import { Card, Field, Input, Select, Button, Alert, Eyebrow, Toggle, Badge } from "../../ds";
import { supabase } from "../../lib/supabaseClient";
import { useUsersAdmin } from "../../hooks/useUsersAdmin";
import { useDriverNames } from "../../hooks/useDriverNames";
import { CATEGORIES } from "../../lib/categories";
import BrainSettingsPanel from "../brain/BrainSettingsPanel";
import PageAccessPanel from "./PageAccessPanel";
import SystemHealthPanel from "./SystemHealthPanel";

// Human-readable labels + a one-line description of what each role can
// actually do -- the raw enum values (dispatcher/mechanic/admin) used to
// show as-is in both the invite form and the Users table, with no
// explanation beyond one terse line about void/roster rights, which read
// as an unexplained "mechanic/admin" pairing.
const ROLES = [
  { value: "dispatcher", label: "Dispatcher", description: "Day-to-day fleet ops — Board, Tracking, Work Orders, Spend. No Settings access." },
  { value: "mechanic", label: "Mechanic", description: "Shop-floor view (Mechanic queue) for logging repairs. Financial/valuation pages (Insurance, Asset Lifecycle, driver compliance) are hidden." },
  { value: "maintenance", label: "Maintenance", description: "Equipment / shop team — the Dispatcher pages plus the Mechanic queue, and the right to approve new repair shops, mark shops do-not-use and merge duplicate shops." },
  { value: "admin", label: "Admin", description: "Everything a Dispatcher can see, plus Settings, user management, and void rights on work orders." },
  { value: "recruiter", label: "Recruiter", description: "Owner-Operator Recruiting only — sees a placeholder for now until the recruiter dashboard is built. No fleet maintenance access." },
  { value: "driver", label: "Driver", description: "Self-service only — can request home-time/time off and see their own requests. Must be linked to a real driver record below." },
];
const ROLE_LABEL = Object.fromEntries(ROLES.map((r) => [r.value, r.label]));

// "Tow" is frontend-only (see CLAUDE.md's category-drift note) -- it's not
// a value of the wo_category Postgres enum, so it can't be a member of the
// asset_reliability_categories wo_category[] column below.
const DB_CATEGORIES = CATEGORIES.filter((c) => c !== "Tow");

// Single-row config, same pattern as IntakeWizard's approval_threshold --
// this just adds an editable UI for it, since a $/hour rate is something
// CLG will plausibly tune more often than a one-time approval cutoff.
function ShopLaborRatePanel() {
  const [rate, setRate] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabase.from("app_settings").select("shop_labor_rate").single().then(({ data }) => {
      setRate(data?.shop_labor_rate != null ? String(data.shop_labor_rate) : "");
      setLoaded(true);
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const { error: err } = await supabase.from("app_settings").update({ shop_labor_rate: Number(rate) || 0 }).eq("id", true);
    setSaving(false);
    if (err) setError(err.message);
    else setSaved(true);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Shop labor rate</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        Multiplied by the mechanic's logged hours to estimate in-house repair cost when a work order is closed.
        Leave at 0 to skip the estimate and enter cost manually instead.
      </p>
      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 12 }}>
        <Field label="Rate ($ / hour)" style={{ maxWidth: 180 }}>
          <Input
            type="number" min="0" step="0.01" disabled={!loaded}
            value={rate}
            onChange={(e) => { setRate(e.target.value); setSaved(false); }}
          />
        </Field>
        <Button size="sm" onClick={save} disabled={saving || !loaded} iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && <span style={{ fontSize: 12.5, color: "var(--clg-royal)", fontWeight: 600 }}>Saved</span>}
      </div>
    </Card>
  );
}

// Owner-operators are charged a flat amount per chargeback (CLG, 2026-09-11)
// instead of the work order's actual cost -- same singleton app_settings
// pattern as ShopLaborRatePanel. Starts blank (spec §5-style: no guessed
// starting figure) rather than defaulting to $0, which would silently
// charge nothing until someone noticed.
function OwnerOperatorChargebackPanel() {
  const [amount, setAmount] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabase.from("app_settings").select("owner_operator_chargeback_amount").single().then(({ data }) => {
      setAmount(data?.owner_operator_chargeback_amount != null ? String(data.owner_operator_chargeback_amount) : "");
      setLoaded(true);
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const { error: err } = await supabase.from("app_settings")
      .update({ owner_operator_chargeback_amount: amount.trim() === "" ? null : Number(amount) })
      .eq("id", true);
    setSaving(false);
    if (err) setError(err.message);
    else setSaved(true);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Owner-operator chargeback amount</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        Flat amount charged back to an owner-operator driver, regardless of the work order's actual cost.
        Leave blank until CLG has confirmed the number — a chargeback won't compute an amount for an
        owner-operator without it.
      </p>
      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 12 }}>
        <Field label="Amount ($)" style={{ maxWidth: 180 }}>
          <Input
            type="number" min="0" step="0.01" disabled={!loaded} placeholder="Not configured"
            value={amount}
            onChange={(e) => { setAmount(e.target.value); setSaved(false); }}
          />
        </Field>
        <Button size="sm" onClick={save} disabled={saving || !loaded} iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && <span style={{ fontSize: 12.5, color: "var(--clg-royal)", fontWeight: 600 }}>Saved</span>}
      </div>
    </Card>
  );
}

// Flat fee for a mid-trip inspection, applied the same way regardless of
// who's being charged (CLG, 2026-09-18) -- unlike the owner-operator
// amount above, this one is never driver-type-conditional, so it starts
// at a real default (30.00) rather than blank/TBD. See useDeductions.js
// for where that distinction is enforced.
function MidTripChargebackPanel() {
  const [amount, setAmount] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabase.from("app_settings").select("midtrip_chargeback_amount").single().then(({ data }) => {
      setAmount(data?.midtrip_chargeback_amount != null ? String(data.midtrip_chargeback_amount) : "");
      setLoaded(true);
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const { error: err } = await supabase.from("app_settings")
      .update({ midtrip_chargeback_amount: amount.trim() === "" ? null : Number(amount) })
      .eq("id", true);
    setSaving(false);
    if (err) setError(err.message);
    else setSaved(true);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Mid-trip inspection fee</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        Flat fee charged for a mid-trip inspection, applied the same way regardless of who it's charged back to —
        a company driver or an owner-operator.
      </p>
      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 12 }}>
        <Field label="Amount ($)" style={{ maxWidth: 180 }}>
          <Input
            type="number" min="0" step="0.01" disabled={!loaded} placeholder="Not configured"
            value={amount}
            onChange={(e) => { setAmount(e.target.value); setSaved(false); }}
          />
        </Field>
        <Button size="sm" onClick={save} disabled={saving || !loaded} iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && <span style={{ fontSize: 12.5, color: "var(--clg-royal)", fontWeight: 600 }}>Saved</span>}
      </div>
    </Card>
  );
}

// Flat fee for an Annual (DOT) Inspection filed in-house (CLG, 2026-11-04),
// same mechanism as MidTripChargebackPanel's own flat mid-trip fee above --
// applied the same way regardless of who it's charged back to.
function AnnualInspectionChargebackPanel() {
  const [amount, setAmount] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabase.from("app_settings").select("annual_inspection_chargeback_amount").single().then(({ data }) => {
      setAmount(data?.annual_inspection_chargeback_amount != null ? String(data.annual_inspection_chargeback_amount) : "");
      setLoaded(true);
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const { error: err } = await supabase.from("app_settings")
      .update({ annual_inspection_chargeback_amount: amount.trim() === "" ? null : Number(amount) })
      .eq("id", true);
    setSaving(false);
    if (err) setError(err.message);
    else setSaved(true);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Annual (DOT) inspection fee</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        Flat fee charged for an annual DOT inspection filed in-house, applied the same way regardless of who it's
        charged back to — a company driver or an owner-operator.
      </p>
      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 12 }}>
        <Field label="Amount ($)" style={{ maxWidth: 180 }}>
          <Input
            type="number" min="0" step="0.01" disabled={!loaded} placeholder="Not configured"
            value={amount}
            onChange={(e) => { setAmount(e.target.value); setSaved(false); }}
          />
        </Field>
        <Button size="sm" onClick={save} disabled={saving || !loaded} iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && <span style={{ fontSize: 12.5, color: "var(--clg-royal)", fontWeight: 600 }}>Saved</span>}
      </div>
    </Card>
  );
}

// Asset_Lifecycle_Disposal_Spec.md §2: the target exit band and reliability
// triggers are "a configurable input, not a fixed rule" -- edited here,
// same singleton-row app_settings pattern as ShopLaborRatePanel above.
// asset_single_invoice_threshold starts blank/null (spec §5, item 2: no
// starting figure yet) rather than a guessed number -- left blank here
// means that trigger simply doesn't fire, and the panel says so.
function AssetLifecycleSettingsPanel() {
  const [targetMiles, setTargetMiles] = useState("");
  const [targetAgeYears, setTargetAgeYears] = useState("");
  const [threshold, setThreshold] = useState("");
  const [categories, setCategories] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabase.from("app_settings")
      .select("asset_target_miles, asset_target_age_years, asset_single_invoice_threshold, asset_reliability_categories")
      .single()
      .then(({ data }) => {
        setTargetMiles(data?.asset_target_miles != null ? String(data.asset_target_miles) : "250000");
        setTargetAgeYears(data?.asset_target_age_years != null ? String(data.asset_target_age_years) : "2");
        setThreshold(data?.asset_single_invoice_threshold != null ? String(data.asset_single_invoice_threshold) : "");
        setCategories(data?.asset_reliability_categories ?? ["Engine", "Transmission"]);
        setLoaded(true);
      });
  }, []);

  const toggleCategory = (cat) => {
    setCategories((prev) => (prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const { error: err } = await supabase.from("app_settings").update({
      asset_target_miles: Number(targetMiles) || 250000,
      asset_target_age_years: Number(targetAgeYears) || 2,
      asset_single_invoice_threshold: threshold.trim() === "" ? null : Number(threshold),
      asset_reliability_categories: categories,
    }).eq("id", true);
    setSaving(false);
    if (err) setError(err.message);
    else setSaved(true);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Asset lifecycle</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        Drives the buy/sell decision signal on each unit's Spend page tile. The target exit band is a default, not
        a hard rule. Leave the single-invoice threshold blank to leave that trigger off until you have a starting
        figure from CLG's own repair history.
      </p>
      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16, marginBottom: 16 }}>
        <Field label="Target miles"><Input type="number" min="0" disabled={!loaded} value={targetMiles} onChange={(e) => { setTargetMiles(e.target.value); setSaved(false); }} /></Field>
        <Field label="Target age (years)"><Input type="number" min="0" step="0.1" disabled={!loaded} value={targetAgeYears} onChange={(e) => { setTargetAgeYears(e.target.value); setSaved(false); }} /></Field>
        <Field label="Single-invoice threshold ($)" help="Blank = off">
          <Input type="number" min="0" step="0.01" disabled={!loaded} placeholder="Not configured" value={threshold} onChange={(e) => { setThreshold(e.target.value); setSaved(false); }} />
        </Field>
      </div>
      <Field label="Repair categories that flag a reliability event" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {DB_CATEGORIES.map((cat) => (
            <button
              key={cat} type="button" disabled={!loaded} onClick={() => toggleCategory(cat)}
              style={{
                padding: "6px 12px", fontSize: 12, borderRadius: "var(--clg-radius-pill)", cursor: "pointer",
                border: "1px solid " + (categories.includes(cat) ? "var(--clg-royal)" : "var(--clg-border-default)"),
                background: categories.includes(cat) ? "var(--clg-royal)" : "#fff",
                color: categories.includes(cat) ? "#fff" : "var(--clg-text-muted)",
              }}
            >
              {cat}
            </button>
          ))}
        </div>
      </Field>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Button size="sm" onClick={save} disabled={saving || !loaded} iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && <span style={{ fontSize: 12.5, color: "var(--clg-royal)", fontWeight: 600 }}>Saved</span>}
      </div>
    </Card>
  );
}

// Mileage-driven insurance premium rates, shown on the Spend page's
// Insurance view. Defaults (13.472 / 1.226) are CLG's real rates as of the
// 2026 policy period, sourced from the CLG Monthly Equipment & Insurance
// Reporter workbook -- update these at each policy renewal rather than
// letting the app quietly run a stale rate.
function InsuranceRatesPanel() {
  const [autoLiability, setAutoLiability] = useState("");
  const [cargo, setCargo] = useState("");
  const [physicalDamage, setPhysicalDamage] = useState("");
  const [trailerDepreciation, setTrailerDepreciation] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabase.from("app_settings")
      .select("insurance_auto_liability_rate_per_100mi, insurance_cargo_rate_per_100mi, insurance_physical_damage_rate_per_100, insurance_trailer_depreciation_pct")
      .single()
      .then(({ data }) => {
        setAutoLiability(data?.insurance_auto_liability_rate_per_100mi != null ? String(data.insurance_auto_liability_rate_per_100mi) : "13.472");
        setCargo(data?.insurance_cargo_rate_per_100mi != null ? String(data.insurance_cargo_rate_per_100mi) : "1.226");
        setPhysicalDamage(data?.insurance_physical_damage_rate_per_100 != null ? String(data.insurance_physical_damage_rate_per_100) : "0.171");
        setTrailerDepreciation(data?.insurance_trailer_depreciation_pct != null ? String(data.insurance_trailer_depreciation_pct) : "0.005");
        setLoaded(true);
      });
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const { error: err } = await supabase.from("app_settings").update({
      insurance_auto_liability_rate_per_100mi: Number(autoLiability) || 0,
      insurance_cargo_rate_per_100mi: Number(cargo) || 0,
      insurance_physical_damage_rate_per_100: Number(physicalDamage) || 0,
      insurance_trailer_depreciation_pct: Number(trailerDepreciation) || 0,
    }).eq("id", true);
    setSaving(false);
    if (err) setError(err.message);
    else setSaved(true);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Insurance rates</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        Rates for the Spend page's Insurance view. Update these at each policy renewal.
      </p>
      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <Field label="Auto Liability ($ / 100 mi)" style={{ maxWidth: 190 }}>
          <Input type="number" min="0" step="0.001" disabled={!loaded} value={autoLiability} onChange={(e) => { setAutoLiability(e.target.value); setSaved(false); }} />
        </Field>
        <Field label="Motor Truck Cargo ($ / 100 mi)" style={{ maxWidth: 190 }}>
          <Input type="number" min="0" step="0.001" disabled={!loaded} value={cargo} onChange={(e) => { setCargo(e.target.value); setSaved(false); }} />
        </Field>
        <Field label="Physical Damage ($ / $100 value)" style={{ maxWidth: 190 }}>
          <Input type="number" min="0" step="0.001" disabled={!loaded} value={physicalDamage} onChange={(e) => { setPhysicalDamage(e.target.value); setSaved(false); }} />
        </Field>
        <Field label="Trailer monthly depreciation" help="e.g. 0.005 = 0.5%/mo" style={{ maxWidth: 190 }}>
          <Input type="number" min="0" step="0.0001" disabled={!loaded} value={trailerDepreciation} onChange={(e) => { setTrailerDepreciation(e.target.value); setSaved(false); }} />
        </Field>
        <Button size="sm" onClick={save} disabled={saving || !loaded} iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && <span style={{ fontSize: 12.5, color: "var(--clg-royal)", fontWeight: 600 }}>Saved</span>}
      </div>
    </Card>
  );
}

// GL account per work order category + default AP payment terms -- what
// the Sage Intacct export needs to fill in ACCT_NO and TERM_NAME on every
// row (see DESIGN_QUEUE.md's "Sage Intacct integration" item). category
// here is plain text, not a DB enum -- kept in sync with CATEGORIES by
// hand, same as everywhere else that list is duplicated.
// Matches CLG's real chart of accounts (confirmed 2026-09-16), not our
// own 10-category taxonomy -- their GL structure splits by asset type
// (Truck/Trailer) and transaction type (Inspection / Tires / Repairs &
// Maintenance [Company or Owner-Operator, trucks only] / Parts), which
// cuts across categories rather than matching them one-to-one. See
// intacctExport.js for how a work order's category collapses into one of
// these buckets. No trailer parts account was given -- trailer parts
// default to the Trailer Repairs & Maint. account in the export unless
// filled in here.
const GL_FIELDS = [
  { key: "truck_inspection_account", label: "Truck — Inspection" },
  { key: "truck_tires_account", label: "Truck — Tires" },
  { key: "truck_repairs_company_account", label: "Truck — Repairs & Maint. (Company)" },
  { key: "truck_repairs_owner_operator_account", label: "Truck — Repairs & Maint. (Owner-Operator)" },
  { key: "truck_parts_account", label: "Truck — Parts" },
  { key: "trailer_inspection_account", label: "Trailer — Inspection" },
  { key: "trailer_tires_account", label: "Trailer — Tires" },
  { key: "trailer_repairs_account", label: "Trailer — Repairs & Maint." },
  { key: "trailer_parts_account", label: "Trailer — Parts (optional, defaults to Repairs & Maint. if blank)" },
];

function IntacctExportSettingsPanel() {
  const [glMap, setGlMap] = useState(null);
  const [defaultTerms, setDefaultTerms] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    Promise.all([
      supabase.from("gl_account_map").select(GL_FIELDS.map((f) => f.key).join(", ")).single(),
      supabase.from("app_settings").select("default_payment_terms").single(),
    ]).then(([glRes, settingsRes]) => {
      const row = glRes.data ?? {};
      setGlMap(Object.fromEntries(GL_FIELDS.map((f) => [f.key, row[f.key] ?? ""])));
      setDefaultTerms(settingsRes.data?.default_payment_terms ?? "");
      setLoaded(true);
    });
  }, []);

  const setField = (key, value) => {
    setGlMap((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    const cleaned = Object.fromEntries(GL_FIELDS.map((f) => [f.key, glMap[f.key].trim() || null]));
    const [glErr, settingsErr] = await Promise.all([
      supabase.from("gl_account_map").update(cleaned).eq("id", true).then(({ error: err }) => err),
      supabase.from("app_settings").update({ default_payment_terms: defaultTerms.trim() || null }).eq("id", true)
        .then(({ error: err }) => err),
    ]);
    setSaving(false);
    if (glErr || settingsErr) setError((glErr || settingsErr).message);
    else setSaved(true);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Sage Intacct export</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        GL account numbers from CLG's real chart of accounts, split by asset type and transaction type — not by
        work order category directly. The Owner-Operator column only applies to a truck marked "Assigned to
        owner-operator" on its Units page entry. A blank account is skipped by the export rather than sent with
        a missing account number.
      </p>
      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px 20px", marginBottom: 16 }}>
        {loaded && GL_FIELDS.map((f) => (
          <Field key={f.key} label={f.label}>
            <Input placeholder="GL account #" value={glMap[f.key]} onChange={(e) => setField(f.key, e.target.value)} />
          </Field>
        ))}
      </div>
      <Field label="Default payment terms" help='e.g. "Net 30" — must match a real Intacct AP term name' style={{ maxWidth: 240, marginBottom: 16 }}>
        <Input disabled={!loaded} placeholder="Not configured" value={defaultTerms} onChange={(e) => { setDefaultTerms(e.target.value); setSaved(false); }} />
      </Field>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Button size="sm" onClick={save} disabled={saving || !loaded} iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && <span style={{ fontSize: 12.5, color: "var(--clg-royal)", fontWeight: 600 }}>Saved</span>}
      </div>
    </Card>
  );
}

// Inline-editable name cell -- local draft state so typing doesn't fire a
// save per keystroke; a save icon appears only once the draft actually
// differs from what's on file, same dirty-tracking pattern the unit
// maintenance schedule editor uses.
function EditableName({ user, onSave }) {
  const [draft, setDraft] = useState(user.full_name || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => { setDraft(user.full_name || ""); }, [user.full_name]);

  const dirty = draft.trim() !== (user.full_name || "") && draft.trim() !== "";

  const save = async () => {
    setSaving(true);
    await onSave(user.id, draft.trim());
    setSaving(false);
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <Input
        value={draft} onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && dirty && !saving) save(); }}
        style={{ fontSize: 12.5, padding: "5px 8px", fontWeight: 600, color: "var(--clg-navy)" }}
      />
      {dirty && (
        <button
          type="button" onClick={save} disabled={saving} title="Save name"
          style={{
            background: "none", border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)",
            cursor: saving ? "not-allowed" : "pointer", padding: "5px 7px", display: "inline-flex", color: "var(--clg-royal)", flexShrink: 0,
          }}
        >
          {saving ? <Loader2 size={12} className="spin" /> : <CheckCircle2 size={12} />}
        </button>
      )}
    </div>
  );
}

// Small icon-only action button (keeps the Users table narrow); the label is the tooltip + accessible name.
function IconAction({ label, tone, disabled, onClick, children }) {
  return (
    <button
      type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}
      style={{
        background: "none", border: "1px solid transparent", borderRadius: "var(--clg-radius-sm)", padding: 6,
        display: "inline-flex", cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1,
        color: tone === "critical" ? "var(--clg-scarlet)" : "var(--clg-royal)",
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = "var(--clg-surface-subtle)"; e.currentTarget.style.borderColor = "var(--clg-border-default)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "none"; e.currentTarget.style.borderColor = "transparent"; }}
    >
      {children}
    </button>
  );
}

function UsersPanel() {
  const { users, loading, error, setFullName, setCanEditRoster, setCanVoidWorkOrders, setCanDeleteWorkOrders, setCanUseMechanicQueue, deleteUser, setActive } = useUsersAdmin();
  const [toggleError, setToggleError] = useState(null);
  const [myId, setMyId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [deletedNote, setDeletedNote] = useState(null);
  const [busyActiveId, setBusyActiveId] = useState(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMyId(data?.user?.id ?? null));
  }, []);

  const onSetActive = async (u, active) => {
    setToggleError(null);
    setDeletedNote(null);
    setConfirmDeleteId(null);
    setBusyActiveId(u.id);
    const err = await setActive(u.id, active);
    setBusyActiveId(null);
    if (err) setToggleError(err);
    else setDeletedNote(active
      ? `${u.email || u.full_name || "User"} is active again and can sign in.`
      : `${u.email || u.full_name || "User"} was deactivated and can't sign in. Reactivate them any time.`);
  };

  const onDelete = async (u) => {
    setToggleError(null);
    setDeletedNote(null);
    setDeletingId(u.id);
    const err = await deleteUser(u.id);
    setDeletingId(null);
    setConfirmDeleteId(null);
    if (err) setToggleError(err);
    else setDeletedNote(`${u.email || u.full_name || "User"} was deleted and can no longer sign in.`);
  };

  const onSaveName = async (userId, fullName) => {
    setToggleError(null);
    const err = await setFullName(userId, fullName);
    if (err) setToggleError(err);
  };

  const onToggle = async (userId, next) => {
    setToggleError(null);
    const err = await setCanEditRoster(userId, next);
    if (err) setToggleError(err);
  };

  const onToggleVoid = async (userId, next) => {
    setToggleError(null);
    const err = await setCanVoidWorkOrders(userId, next);
    if (err) setToggleError(err);
  };

  const onToggleDelete = async (userId, next) => {
    setToggleError(null);
    const err = await setCanDeleteWorkOrders(userId, next);
    if (err) setToggleError(err);
  };

  const onToggleMechanicQueue = async (userId, next) => {
    setToggleError(null);
    const err = await setCanUseMechanicQueue(userId, next);
    if (err) setToggleError(err);
  };

  return (
    <Card>
      <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700, marginBottom: 4 }}>Users</h3>
      <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 16 }}>
        Drivers rights controls who can add, edit, or remove records on the Drivers page.
        Void rights controls who can void/un-void a work order (reversible, keeps history).
        Delete rights controls who can permanently delete a work order (not reversible) --
        keep this narrow. Mechanic queue controls who can access the Mechanic queue
        regardless of role. Admins always have all four. Deactivate blocks someone from signing in
        but keeps their account and history (reversible); Delete removes their login permanently.
      </p>

      {error && <Alert tone="critical" title="Couldn't load users" style={{ marginBottom: 16 }}>{error}</Alert>}
      {toggleError && <Alert tone="critical" title="Couldn't complete that change" style={{ marginBottom: 16 }}>{toggleError}</Alert>}
      {deletedNote && <Alert tone="brand" title="Done" style={{ marginBottom: 16 }}>{deletedNote}</Alert>}

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "24px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
          <Loader2 size={16} className="spin" /> Loading users…
        </div>
      ) : users.length === 0 ? (
        <div style={{ padding: "24px 0", textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13 }}>No users yet.</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--clg-size-small)" }}>
          <thead>
            <tr>
              {[
                ["Name", "left", null],
                ["Email", "left", null],
                ["Role", "left", null],
                ["Drivers", "center", "Drivers rights: add, edit or remove records on the Drivers page"],
                ["Void", "center", "Void rights: void / un-void a work order"],
                ["Delete", "center", "Delete rights: permanently delete a work order"],
                ["Mech. queue", "center", "Access to the Mechanic queue regardless of role"],
                ["", "right", null],
              ].map(([h, align, tip], hi) => (
                <th key={h || `col-${hi}`} title={tip || undefined} style={{
                  textAlign: align, padding: "8px 6px", fontFamily: "var(--clg-font-heading)",
                  fontSize: 10, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", whiteSpace: "nowrap",
                  color: "var(--clg-text-brand)", borderBottom: "2px solid var(--clg-border-default)", cursor: tip ? "help" : "default",
                }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map((u, i) => {
              const rowBg = i % 2 ? "var(--clg-surface-subtle)" : "transparent";
              const cellBase = { padding: "6px", borderBottom: "1px solid var(--clg-border-subtle)" };
              const confirming = confirmDeleteId === u.id;
              return (
                <Fragment key={u.id}>
                  <tr style={{ background: rowBg }}>
                    <td style={{ ...cellBase, minWidth: 130, opacity: u.is_inactive ? 0.6 : 1 }}>
                      <EditableName user={u} onSave={onSaveName} />
                    </td>
                    <td style={{ ...cellBase, color: "var(--clg-text-muted)", fontSize: 12, wordBreak: "break-word", maxWidth: 210, opacity: u.is_inactive ? 0.6 : 1 }}>
                      {u.email || "—"}
                    </td>
                    <td style={{ ...cellBase, opacity: u.is_inactive ? 0.6 : 1 }}>
                      <Badge tone={u.role === "admin" ? "brand" : "neutral"}>{ROLE_LABEL[u.role] || u.role}</Badge>
                      {u.is_inactive && <span style={{ marginLeft: 6 }}><Badge tone="neutral">Inactive</Badge></span>}
                    </td>
                    <td style={{ ...cellBase, textAlign: "center" }}>
                      <Toggle checked={u.can_edit_roster} onChange={(next) => onToggle(u.id, next)} />
                    </td>
                    <td style={{ ...cellBase, textAlign: "center" }}>
                      <Toggle checked={u.can_void_work_orders} onChange={(next) => onToggleVoid(u.id, next)} />
                    </td>
                    <td style={{ ...cellBase, textAlign: "center" }}>
                      <Toggle checked={u.can_delete_work_orders} onChange={(next) => onToggleDelete(u.id, next)} />
                    </td>
                    <td style={{ ...cellBase, textAlign: "center" }}>
                      <Toggle checked={u.can_use_mechanic_queue} onChange={(next) => onToggleMechanicQueue(u.id, next)} />
                    </td>
                    <td style={{ ...cellBase, textAlign: "right", whiteSpace: "nowrap" }}>
                      {u.id === myId || u.role === "planning_agent" ? (
                        <span style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>{u.id === myId ? "You" : "System"}</span>
                      ) : (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                          <IconAction
                            label={u.is_inactive ? "Reactivate (allow sign-in again)" : "Deactivate (block sign-in, keep account)"}
                            disabled={busyActiveId === u.id}
                            onClick={() => onSetActive(u, !!u.is_inactive)}
                          >
                            {busyActiveId === u.id ? <Loader2 size={15} className="spin" /> : u.is_inactive ? <UserCheck size={15} /> : <UserX size={15} />}
                          </IconAction>
                          <IconAction label="Delete user permanently" tone="critical" onClick={() => { setDeletedNote(null); setConfirmDeleteId(confirming ? null : u.id); }}>
                            <Trash2 size={15} />
                          </IconAction>
                        </span>
                      )}
                    </td>
                  </tr>
                  {confirming && (
                    <tr style={{ background: "var(--clg-surface-subtle)" }}>
                      <td colSpan={8} style={{ padding: "8px 10px", borderBottom: "1px solid var(--clg-border-subtle)" }}>
                        <span style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 12.5, color: "var(--clg-text-body)" }}>
                            Permanently delete <strong>{u.email || u.full_name}</strong>? This can't be undone. (Use Deactivate to keep their account.)
                          </span>
                          <Button size="sm" variant="secondary" disabled={deletingId === u.id} onClick={() => onDelete(u)}
                            iconLeft={deletingId === u.id ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}>
                            {deletingId === u.id ? "Deleting…" : "Yes, delete"}
                          </Button>
                          <Button size="sm" variant="quiet" disabled={deletingId === u.id} onClick={() => setConfirmDeleteId(null)}>Cancel</Button>
                        </span>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
    </Card>
  );
}

export default function SettingsView() {
  const [brainUserId, setBrainUserId] = useState(null);
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setBrainUserId(data?.user?.id ?? null)); }, []);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState("dispatcher");
  const [driverId, setDriverId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [invited, setInvited] = useState(null);
  const { options: driverOptions } = useDriverNames();
  // Only real, Alvys-synced drivers (a non-null id) are selectable here --
  // unlike DriverPicker elsewhere, there's no "+ Add a new driver" escape
  // hatch, since a driver login has to link to a real drivers.id row
  // (invite-user rejects role "driver" without one).
  const realDrivers = driverOptions.filter((d) => d.id != null);

  const onSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setInvited(null);
    const { data, error: fnError } = await supabase.functions.invoke("invite-user", {
      body: { email: email.trim(), fullName: fullName.trim() || null, role, driverId: role === "driver" ? driverId || null : null },
    });
    setSubmitting(false);
    if (fnError) {
      setError(fnError.message);
    } else if (data?.error) {
      setError(data.error);
    } else {
      setInvited(data);
      setEmail("");
      setFullName("");
      setRole("dispatcher");
      setDriverId("");
    }
  };

  return (
    <div style={{ padding: "28px", fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", maxWidth: 800, margin: "0 auto" }}>
      <div style={{ marginBottom: 32 }}>
        <SystemHealthPanel />
      </div>

      <div style={{ marginBottom: 20 }}>
        <Eyebrow tone="brand">Settings</Eyebrow>
        <h2 style={{ fontSize: "var(--clg-size-h4)", fontWeight: 700, marginTop: 4 }}>Invite a user</h2>
        <p style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginTop: 4 }}>
          Sends an email invite. They'll set their own password and land signed in — same flow as any other account here.
        </p>
      </div>

      <Card>
        {error && <Alert tone="critical" title="Couldn't send invite" style={{ marginBottom: 16 }}>{error}</Alert>}
        {invited && (
          <Alert tone="brand" title="Invite sent" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <CheckCircle2 size={14} /> {invited.email} invited as {ROLE_LABEL[invited.role] || invited.role}.
            </div>
          </Alert>
        )}

        <form onSubmit={onSubmit}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
            <Field label="Email" required>
              <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@clgdelivers.com" />
            </Field>
            <Field label="Full name" help="Optional">
              <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Jane Smith" />
            </Field>
          </div>

          <Field label="Role" style={{ marginBottom: role === "driver" ? 16 : 20 }}>
            <Select value={role} onChange={(e) => setRole(e.target.value)} options={ROLES.map(({ value, label }) => ({ value, label }))} />
            <p style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginTop: 6 }}>
              {ROLES.find((r) => r.value === role)?.description}
            </p>
          </Field>

          {role === "driver" && (
            <Field label="Linked driver" required style={{ marginBottom: 20 }}>
              <Select
                required
                value={driverId}
                onChange={(e) => setDriverId(e.target.value)}
                placeholder="Choose a driver"
                options={realDrivers.map((d) => ({ value: d.id, label: d.name }))}
              />
              {realDrivers.length === 0 && (
                <p style={{ fontSize: 11.5, color: "var(--clg-scarlet)", marginTop: 6 }}>
                  No synced drivers found yet — the Alvys driver sync needs to run before a driver account can be linked.
                </p>
              )}
            </Field>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <Button type="submit" size="sm" disabled={submitting || (role === "driver" && !driverId)} iconLeft={submitting ? <Loader2 size={14} className="spin" /> : <UserPlus size={14} />}>
              {submitting ? "Sending…" : "Send invite"}
            </Button>
          </div>
        </form>
      </Card>

      <div style={{ marginTop: 32 }}>
        <ShopLaborRatePanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <OwnerOperatorChargebackPanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <MidTripChargebackPanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <AnnualInspectionChargebackPanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <AssetLifecycleSettingsPanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <InsuranceRatesPanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <IntacctExportSettingsPanel />
      </div>

      {/* The Users table has 8 columns; break it out of the 800px settings column so the
          Deactivate/Delete buttons aren't hidden off to the right. */}
      <div style={{ marginTop: 32, position: "relative", left: "50%", transform: "translateX(-50%)", width: "max(100%, min(1180px, calc(100vw - 310px)))" }}>
        <UsersPanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <PageAccessPanel />
      </div>

      <div style={{ marginTop: 32 }}>
        <BrainSettingsPanel userId={brainUserId} />
      </div>
    </div>
  );
}
