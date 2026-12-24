import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, MapPin, Phone, X } from "lucide-react";
import { Alert, Badge, Button, Field, Input, Select } from "../../ds";
import { CATEGORIES } from "../../lib/categories";
import { recommendShops, chooseShop, mapsLink } from "../../hooks/useShopDb";

// Breakdown "Find a shop" (repair shop database, spec 6). Ranks CLG's own approved shops near the truck by distance and
// our history with them for this kind of work. Advice only: nothing is called, sent or dispatched — the dispatcher
// phones the shop and presses Choose, which records the pick (and puts the shop on the work order, or opens one).
// Every run is saved for the monthly "was #1 picked" report.
const card = { background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "14px 16px" };
const muted = { fontSize: 12, color: "var(--clg-text-muted)" };
const money = (n) => (n == null ? null : "$" + Math.round(Number(n)).toLocaleString());

function ago(iso) {
  if (!iso) return "unknown time";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

export default function FindShopPanel({ unit, workOrderId = null, defaultCategory = "General Repair", defaultCanMove, onClose, onChosen, initialLocation = "", locationLabel = null, autoRun = false }) {
  const [category, setCategory] = useState(CATEGORIES.includes(defaultCategory) ? defaultCategory : "General Repair");
  const [canMove, setCanMove] = useState(defaultCanMove ?? unit?.can_move_load ?? true);
  const [manual, setManual] = useState(initialLocation);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [res, setRes] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [openWo, setOpenWo] = useState(!workOrderId);

  const run = async () => {
    setBusy(true); setErr(null); setChosen(null);
    let lat = null, lng = null;
    if (manual.trim()) {
      const m = manual.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if (!m) { setErr('Enter the location as "latitude, longitude" (e.g. 30.33, -81.65) — copy it from a map pin.'); setBusy(false); return; }
      lat = Number(m[1]); lng = Number(m[2]);
    }
    const { data, error } = await recommendShops({ unitId: unit.id, category, canMove, lat, lng, workOrderId });
    setBusy(false);
    if (error) setErr(error); else setRes(data);
  };

  const choose = async (r) => {
    setBusy(true); setErr(null);
    const { data, error } = await chooseShop({ recoId: res.id, vendorId: r.vendor_id, createWorkOrder: !workOrderId && openWo });
    setBusy(false);
    if (error) { setErr(error); return; }
    setChosen({ ...r, ...data });
  };
  // The parent refreshes (work order / unit) only once the panel closes — refreshing right away would redraw the page
  // and lose the confirmation.
  const close = () => { if (chosen) onChosen?.(chosen); onClose?.(); };

  // Opened from the Find a shop page with everything already answered: search straight away (once).
  const autoRan = useRef(false); // run once, even when React runs effects twice in development
  useEffect(() => {
    if (autoRun && !autoRan.current) { autoRan.current = true; run(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pendingSettings = new Set(res?.settings_pending ?? []);
  const dflt = (k) => (pendingSettings.has(k) ? " (Default)" : "");

  return (
    <div style={{ ...card, marginBottom: 16, borderTop: "3px solid var(--clg-royal)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 16, color: "var(--clg-navy)" }}>Find a shop for {unit.number}</div>
        {onClose && <button type="button" onClick={close} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-text-muted)" }}><X size={18} /></button>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, alignItems: "end" }}>
        <Field label="Problem">
          <Select value={category} onChange={(e) => setCategory(e.target.value)} options={CATEGORIES} />
        </Field>
        <Field label="Can the truck move?">
          <Select value={canMove ? "yes" : "no"} onChange={(e) => setCanMove(e.target.value === "yes")}
            options={[{ value: "yes", label: "Yes — can drive to a shop" }, { value: "no", label: "No — needs tow / mobile" }]} />
        </Field>
        <Field label="Location" help={`Blank = truck's Samsara position${unit.current_location ? ` (${unit.current_location})` : ""}`}>
          <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="lat, lng (optional)" />
        </Field>
        <Button onClick={run} disabled={busy}>{busy && !res ? <Loader2 size={14} className="spin" /> : "Find shops"}</Button>
      </div>
      {err && <Alert tone="critical" style={{ marginTop: 10 }}>{err}</Alert>}

      {res && (
        <div style={{ marginTop: 14 }}>
          <div style={{ ...muted, marginBottom: 8 }}>
            {res.location?.source === "manual" ? `Using the location you entered${locationLabel && manual === initialLocation ? ` (${locationLabel})` : ""}` : `Truck position from Samsara, ${ago(res.location?.as_of)}`}
            {res.location?.stale && <strong style={{ color: "var(--clg-scarlet)" }}> — position may be old; enter the current location if the truck has moved</strong>}
            {" · "}searched {Math.round(res.radius_used_mi)} mi{res.expanded ? dflt("radius_expand_mi") + " (widened — too few shops closer)" : dflt("radius_mi")}
            {" · "}shows top {res.results.length}{dflt("max_results")}
            {pendingSettings.has("weights") && " · ranking weights: Default"}
          </div>
          {res.results.length === 0 && (
            <div style={{ ...muted, padding: "10px 0" }}>
              None of our approved shops with {category.toLowerCase()} history are within {Math.round(res.radius_used_mi)} miles.
            </div>
          )}
          <div style={{ display: "grid", gap: 10 }}>
            {res.results.map((r) => (
              <div key={r.vendor_id} style={{ border: "1px solid var(--clg-border-subtle)", borderRadius: "var(--clg-radius-md)", padding: "10px 12px",
                background: chosen?.vendor_id === r.vendor_id ? "var(--clg-surface-subtle)" : "#fff" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 700, color: "var(--clg-navy)" }}>#{r.rank} {r.name}</span>
                  <span style={{ fontSize: 12.5 }}>{r.approx_location ? "~" : ""}{r.miles} mi · ~{r.drive_minutes} min</span>
                  {(r.badges ?? []).map((b) => <Badge key={b} tone={b === "Limited history" ? "neutral" : "brand"}>{b}</Badge>)}
                  {r.approx_location && <Badge tone="neutral">Approx. location</Badge>}
                </div>
                <div style={{ fontSize: 12.5, marginTop: 4 }}>{r.reason}</div>
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 6, fontSize: 12.5 }}>
                  {r.phone && <a href={`tel:${r.phone}`} style={{ display: "inline-flex", gap: 4, alignItems: "center", color: "var(--clg-royal)" }}><Phone size={13} /> {r.phone}</a>}
                  {(r.address || r.lat) && (
                    <a href={mapsLink(r)} target="_blank" rel="noreferrer" style={{ display: "inline-flex", gap: 4, alignItems: "center", color: "var(--clg-royal)" }}>
                      <MapPin size={13} /> {r.address || "Map"}
                    </a>
                  )}
                  <span style={muted}>
                    {[`${r.jobs_in_category} ${category.toLowerCase()} job${r.jobs_in_category === 1 ? "" : "s"}`,
                      r.median_cost != null && `median ${money(r.median_cost)}${r.fleet_median_cost != null ? ` (fleet ${money(r.fleet_median_cost)})` : ""}`,
                      r.avg_turnaround_days != null && `avg ${r.avg_turnaround_days} d turnaround`,
                      r.last_used && `last used ${r.last_used}`].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  {chosen?.vendor_id === r.vendor_id ? (
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--clg-royal)" }}>
                      Chosen{chosen.work_order === "work order opened" ? " — work order opened" : chosen.work_order === "vendor set on work order" ? " — set on the work order" : chosen.work_order?.startsWith("work order already") ? " — the work order already had a shop; left as is" : ""}
                    </span>
                  ) : (
                    <Button size="sm" disabled={busy || !!chosen} onClick={() => choose(r)}>Choose</Button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {!workOrderId && !chosen && res.results.length > 0 && (
            <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12.5, marginTop: 10, cursor: "pointer" }}>
              <input type="checkbox" checked={openWo} onChange={(e) => setOpenWo(e.target.checked)} /> Open a work order for this breakdown when I choose a shop
            </label>
          )}
          <div style={{ ...muted, marginTop: 10, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            Not enough options? Check TruckDown by hand:
            <a href="https://www.truckdown.com/" target="_blank" rel="noreferrer" style={{ display: "inline-flex", gap: 4, alignItems: "center", color: "var(--clg-royal)" }}>
              truckdown.com <ExternalLink size={12} />
            </a>
            — a shop you use from there shows up here once its receipt comes in.
          </div>
        </div>
      )}
    </div>
  );
}
