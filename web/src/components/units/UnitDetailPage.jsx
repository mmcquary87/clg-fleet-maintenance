import { useState } from "react";
import { ArrowLeft, Loader2, MapPin, Pencil, Lock } from "lucide-react";
import { Badge, Alert, Input, Button, Field } from "../../ds";
import { useUnitDetail } from "../../hooks/useUnitDetail";
import { cityStateFromAddress } from "../../lib/formatLocation";
import UnitInfoCard from "../intake/UnitInfoCard";
import {
  Section, CurrentLoadSection, MaintenanceSchedule, WorkOrderHistory, FaultCodeNotifyPanel, money,
} from "../shared/unitDetailShared";
import AssetLifecycleCard from "./AssetLifecycleCard";
import UnitDocumentsPanel from "./UnitDocumentsPanel";
import UnitCheckinsPanel from "./UnitCheckinsPanel";
import UnitInspectionsPanel from "./UnitInspectionsPanel";
import UnitInventoryPanel from "./UnitInventoryPanel";
import UnitDevicesCard from "./UnitDevicesCard";
import TractorInspectionForm from "../mechanic/TractorInspectionForm";
import FindShopPanel from "../shared/FindShopPanel";
import { inspectionFiledMessage } from "../../lib/tractorInspectionItems";

const OWNERSHIP_LABEL = { owned: "CLG-owned", penske_lease: "Penske lease", hale_lease: "Hale lease" };
const OWNERSHIP_TONE = { owned: "neutral", penske_lease: "brand", hale_lease: "brand" };

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "service", label: "Service" },
  { id: "value", label: "Value & Insurance" },
  { id: "documents", label: "Documents" },
  { id: "inventory", label: "Inventory" },
  { id: "compliance", label: "Compliance" },
];

function fmtDate(d) {
  return d ? new Date(d + "T00:00:00").toLocaleDateString() : "Not on file";
}

// Year / make / model / VIN. Alvys is the normal source and rewrites these every 6 hours, so an edit
// here "locks" them against the sync (set_unit_identity); "Use Alvys values again" unlocks.
function IdentityCard({ unit, setIdentity, decodeVin }) {
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ year: "", make: "", model: "", vin: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const start = () => {
    setF({ year: unit.year ?? "", make: unit.make ?? "", model: unit.model ?? "", vin: unit.vin ?? "" });
    setMsg(null); setErr(null); setEditing(true);
  };
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  const fromVin = async () => {
    setBusy(true); setErr(null); setMsg(null);
    const { result, error } = await decodeVin(f.vin);
    setBusy(false);
    if (error) { setErr(error); return; }
    setF((p) => ({ ...p, year: result.year ?? p.year, make: result.make ?? p.make, model: result.model ?? p.model }));
    setMsg(result.errorCode && result.errorCode !== "0" ? `Partial decode: ${result.errorText}` : "Filled from the VIN — review, then save.");
  };

  const save = async (lock = true) => {
    setBusy(true); setErr(null);
    const e = await setIdentity({ ...f, lock });
    setBusy(false);
    if (e) setErr(e.message); else setEditing(false);
  };

  const unlock = async () => {
    setBusy(true); setErr(null);
    const e = await setIdentity({ year: unit.year, make: unit.make, model: unit.model, vin: unit.vin, lock: false });
    setBusy(false);
    if (e) setErr(e.message);
  };

  const missing = !unit.year || !unit.make || !unit.model || !unit.vin;
  const box = { border: "1px solid var(--clg-border-subtle)", borderRadius: "var(--clg-radius-sm)", padding: "12px 14px", marginBottom: 16, background: "#fff" };

  if (!editing) {
    return (
      <div style={box}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)" }}>Unit details</span>
          {unit.identity_locked && <Badge tone="neutral"><Lock size={10} style={{ marginRight: 4 }} />Set by hand — Alvys won't overwrite</Badge>}
          {missing && <Badge tone="accent">Missing details</Badge>}
          <span style={{ flex: 1 }} />
          {unit.identity_locked && <Button size="sm" variant="quiet" onClick={unlock} disabled={busy}>Use Alvys values again</Button>}
          <Button size="sm" variant="quiet" onClick={start} iconLeft={<Pencil size={13} />}>Edit details</Button>
        </div>
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginTop: 8, fontSize: 13, color: "var(--clg-text-body)" }}>
          {[["Year", unit.year], ["Make", unit.make], ["Model", unit.model], ["VIN", unit.vin]].map(([k, v]) => (
            <div key={k}><div style={{ fontSize: 10.5, color: "var(--clg-text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{k}</div>{v || <span style={{ color: "var(--clg-scarlet)" }}>Not on file</span>}</div>
          ))}
        </div>
        {err && <div style={{ color: "var(--clg-scarlet)", fontSize: 12, marginTop: 8 }}>{err}</div>}
      </div>
    );
  }

  return (
    <div style={box}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 10 }}>Edit unit details</div>
      <div style={{ display: "grid", gridTemplateColumns: "100px 1fr 1fr", gap: 12, marginBottom: 12 }}>
        <Field label="Year"><Input type="number" value={f.year} onChange={set("year")} /></Field>
        <Field label="Make"><Input value={f.make} onChange={set("make")} /></Field>
        <Field label="Model"><Input value={f.model} onChange={set("model")} /></Field>
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", marginBottom: 12 }}>
        <Field label="VIN" style={{ flex: 1 }}><Input value={f.vin} onChange={set("vin")} placeholder="17-character VIN" /></Field>
        <Button size="sm" variant="outline" onClick={fromVin} disabled={busy || f.vin.trim().length !== 17}>
          {busy ? <Loader2 size={13} className="spin" /> : "Fill year / make / model from VIN"}
        </Button>
      </div>
      {msg && <div style={{ fontSize: 12, color: "var(--clg-text-muted)", marginBottom: 8 }}>{msg}</div>}
      {err && <div style={{ color: "var(--clg-scarlet)", fontSize: 12, marginBottom: 8 }}>{err}</div>}
      <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginBottom: 10 }}>
        Saving keeps these values even when Alvys syncs (every 6 hours). Use "Use Alvys values again" to hand control back.
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <Button size="sm" onClick={() => save(true)} disabled={busy}>Save</Button>
        <Button size="sm" variant="quiet" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
      </div>
    </div>
  );
}

// A standing, editable issue status per unit -- distinct from
// can_move_load (the boolean "truck down" flag set by the intake
// wizard's "Unit down" severity) and from any single work order's own
// complaint/description. Matches the Issue Tag / Issue Tag Note concept
// on CLG's own Alvys trailer-tracking screen (units.issue_tag/
// issue_tag_note, 20260930000000) -- CLG OS's own source of truth for it
// today; whether/how it ever syncs to Alvys is still open.
function IssueCard({ unit, onSave, saving }) {
  const [editing, setEditing] = useState(false);
  const [tag, setTag] = useState(unit.issue_tag || "");
  const [note, setNote] = useState(unit.issue_tag_note || "");

  const startEdit = () => {
    setTag(unit.issue_tag || "");
    setNote(unit.issue_tag_note || "");
    setEditing(true);
  };

  const save = async () => {
    await onSave({ issue_tag: tag.trim() || null, issue_tag_note: note.trim() || null });
    setEditing(false);
  };

  const clear = async () => {
    await onSave({ issue_tag: null, issue_tag_note: null });
    setEditing(false);
  };

  if (!editing && !unit.issue_tag && !unit.issue_tag_note) {
    return (
      <Section title="Current issue">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 13, color: "var(--clg-text-muted)" }}>No issue tag set.</span>
          <Button variant="outline" size="sm" onClick={startEdit}>Set issue tag</Button>
        </div>
      </Section>
    );
  }

  return (
    <Section title="Current issue">
      {editing ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Issue tag, e.g. Resolution Pending Completion" disabled={saving} />
          <textarea
            value={note} onChange={(e) => setNote(e.target.value)} disabled={saving}
            placeholder="Issue tag note" rows={3}
            style={{
              width: "100%", boxSizing: "border-box", fontFamily: "var(--clg-font-body)", fontSize: 13,
              color: "var(--clg-text-body)", background: "var(--clg-surface-page)", border: "1px solid var(--clg-border-default)",
              borderRadius: "var(--clg-radius-sm)", padding: "10px 12px", resize: "vertical",
            }}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <Button size="sm" disabled={saving} onClick={save}>Save</Button>
            <Button variant="outline" size="sm" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div>
          <Badge tone="accent">{unit.issue_tag || "Untagged"}</Badge>
          {unit.issue_tag_note && <div style={{ fontSize: 13, color: "var(--clg-text-body)", marginTop: 8 }}>{unit.issue_tag_note}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <Button variant="outline" size="sm" onClick={startEdit}>Edit</Button>
            <Button variant="quiet" size="sm" disabled={saving} onClick={clear}>Clear issue</Button>
          </div>
        </div>
      )}
    </Section>
  );
}

// The full per-unit view for the Units page (as opposed to the lighter
// UnitDrawer slide-over used from Board/Tracking/Work Orders) -- room for
// everything a unit accumulates over its life: info, service history,
// value/insurance/lease standing, documents/photos, and a compliance log
// including driver check-in/check-out. Shares its section content with
// UnitDrawer via unitDetailShared.jsx rather than duplicating it.
export default function UnitDetailPage({ unitId, onBack, canViewAssetLifecycle }) {
  const { unit, orders, openDefects, recentFaults, trip, hos, maintenanceDue, loading, error, reload, updateSchedule, setIdentity, decodeVin } = useUnitDetail(unitId);
  const [tab, setTab] = useState("overview");
  const [inspecting, setInspecting] = useState(null); // null | "assignment" (check out) | "return" (check in)
  const [findingShop, setFindingShop] = useState(false);
  const [filedNotice, setFiledNotice] = useState(null);
  const [inspectionsKey, setInspectionsKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);

  const handleSave = async (fields) => {
    setSaving(true);
    setSaveError(null);
    const err = await updateSchedule(fields);
    if (err) setSaveError(err.message);
    setSaving(false);
  };

  if (loading) {
    return <div style={{ padding: 40, display: "flex", justifyContent: "center", color: "var(--clg-text-muted)" }}><Loader2 size={18} className="spin" /></div>;
  }
  if (error || !unit) {
    return (
      <div style={{ padding: 24 }}>
        <button onClick={onBack} style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", marginBottom: 12 }}>
          <ArrowLeft size={14} /> Back to Units
        </button>
        <div style={{ color: "var(--clg-scarlet)", fontSize: 13 }}>{error || "Unit not found."}</div>
      </div>
    );
  }

  if (inspecting) {
    return (
      <TractorInspectionForm
        initialUnitNumber={unit.number}
        inspectionType={inspecting}
        backLabel={`Back to unit ${unit.number}`}
        onCancel={() => setInspecting(null)}
        onFiled={(id, raisedCount, extra) => {
          setInspecting(null);
          setFiledNotice(inspectionFiledMessage(raisedCount, extra));
          setInspectionsKey((k) => k + 1);
          reload?.();
        }}
      />
    );
  }

  const ytdSpend = orders
    .filter((o) => o.date_closed && new Date(o.date_closed).getFullYear() === new Date().getFullYear())
    .reduce((s, o) => s + Number(o.cost || 0), 0);

  return (
    <div style={{ padding: "24px 28px", maxWidth: 900, margin: "0 auto" }}>
      <button onClick={onBack} style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", marginBottom: 16, fontSize: 13 }}>
        <ArrowLeft size={14} /> Back to Units
      </button>

      {filedNotice && <Alert tone="success" title={filedNotice} style={{ marginBottom: 14 }} onDismiss={() => setFiledNotice(null)} />}

      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: "var(--clg-size-h4)", fontWeight: 700, color: "var(--clg-navy)", margin: 0 }}>Unit {unit.number}</h2>
        <Badge tone={OWNERSHIP_TONE[unit.ownership] || "neutral"}>{OWNERSHIP_LABEL[unit.ownership] || "CLG-owned"}</Badge>
        {!unit.is_active && <Badge tone="critical">Inactive</Badge>}
        {unit.plate_number && <Badge tone="neutral">Plate {unit.plate_state ? `${unit.plate_state} ` : ""}{unit.plate_number}</Badge>}
        {unit.type === "Truck" && (
          <button
            onClick={() => handleSave({ owner_operator_assigned: !unit.owner_operator_assigned })}
            disabled={saving}
            title="Routes this truck's repair costs to the Owner-Operator GL account instead of Company"
            style={{
              border: "1px solid " + (unit.owner_operator_assigned ? "var(--clg-royal)" : "var(--clg-border-default)"),
              background: unit.owner_operator_assigned ? "var(--clg-royal)" : "#fff",
              color: unit.owner_operator_assigned ? "#fff" : "var(--clg-text-muted)",
              borderRadius: "var(--clg-radius-pill)", padding: "4px 10px", fontSize: 11, fontWeight: 700,
              letterSpacing: "0.04em", textTransform: "uppercase", cursor: "pointer",
            }}
          >
            {unit.owner_operator_assigned ? "O/O assigned" : "+ Mark O/O"}
          </button>
        )}
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button size="sm" variant="outline" onClick={() => setFindingShop((v) => !v)}>Find a shop</Button>
          {unit.type === "Truck" && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setInspecting("assignment")}>Truck check out</Button>
              <Button size="sm" variant="secondary" onClick={() => setInspecting("return")}>Truck check in</Button>
            </>
          )}
        </span>
      </div>
      {findingShop && (
        <div style={{ marginTop: 10 }}>
          <FindShopPanel unit={unit} onClose={() => setFindingShop(false)} onChosen={() => reload?.()} />
        </div>
      )}
      {(unit.kill_switch_location || unit.prepass_number || unit.loves_rfid_number) && (
        <div style={{ fontSize: 12.5, color: "var(--clg-text-body)", marginBottom: 6 }}>
          {[unit.kill_switch_location && `Kill switch: ${unit.kill_switch_location}`,
            unit.prepass_number && `Prepass ${unit.prepass_number}`,
            unit.loves_rfid_number && `Love's RFID ${unit.loves_rfid_number}`].filter(Boolean).join(" · ")}
        </div>
      )}
      <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 18 }}>
        {[unit.type, unit.year && unit.make && unit.model ? `${unit.year} ${unit.make} ${unit.model}` : null, unit.vin]
          .filter(Boolean).join(" · ")}
      </div>

      <div style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--clg-border-subtle)", marginBottom: 20, overflowX: "auto" }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: "10px 14px", background: "none", border: "none", cursor: "pointer",
              fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap",
              color: tab === t.id ? "var(--clg-royal)" : "var(--clg-text-muted)",
              borderBottom: tab === t.id ? "2px solid var(--clg-royal)" : "2px solid transparent",
              marginBottom: -1,
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div>
          <div style={{ marginBottom: 20 }}>
            <UnitInfoCard unit={unit} />
          </div>
          <IdentityCard unit={unit} setIdentity={setIdentity} decodeVin={decodeVin} />
          <IssueCard unit={unit} onSave={handleSave} saving={saving} />
          {saveError && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 12 }}>{saveError}</Alert>}
          <Section title="Current load & HOS">
            <CurrentLoadSection trip={trip} hos={hos} />
          </Section>
          {unit.current_location && (
            <Section title="Live location">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <MapPin size={16} style={{ color: "var(--clg-text-muted)", flexShrink: 0 }} />
                <span style={{ fontSize: 15, fontWeight: 600, color: "var(--clg-text-heading)" }}>
                  {cityStateFromAddress(unit.current_location)}
                </span>
              </div>
              {unit.samsara_synced_at && (
                <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginTop: 4 }}>
                  As of {new Date(unit.samsara_synced_at).toLocaleString()}
                </div>
              )}
            </Section>
          )}
        </div>
      )}

      {tab === "service" && (
        <div>
          <Section title="Maintenance schedule">
            {saveError && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 12 }}>{saveError}</Alert>}
            <MaintenanceSchedule unit={unit} maintenanceDue={maintenanceDue} onSave={handleSave} saving={saving} />
          </Section>
          <Section title={`Work order history (${orders.length}) · YTD spend ${money(ytdSpend)}`}>
            <WorkOrderHistory orders={orders} />
          </Section>
        </div>
      )}

      {tab === "value" && (
        <div>
          <Section title="Ownership & lease">
            <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--clg-text-muted)" }}>Ownership</span>
                <span style={{ color: "var(--clg-text-body)", fontWeight: 600 }}>{OWNERSHIP_LABEL[unit.ownership] || "CLG-owned"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--clg-text-muted)" }}>Current value</span>
                <span style={{ color: "var(--clg-text-body)", fontWeight: 600 }}>
                  {unit.current_market_value != null ? money(unit.current_market_value) : "Not on file"}
                  {unit.current_market_value_date ? ` (as of ${fmtDate(unit.current_market_value_date)})` : ""}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--clg-text-muted)" }}>In service since</span>
                <span style={{ color: "var(--clg-text-body)" }}>{fmtDate(unit.in_service_date)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--clg-text-muted)" }}>Plate expires</span>
                <span style={{ color: "var(--clg-text-body)" }}>{fmtDate(unit.plate_expires_at)}</span>
              </div>
              {unit.lease_reference && (
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--clg-text-muted)" }}>Lessor reference</span>
                  <span style={{ color: "var(--clg-text-body)", textAlign: "right", maxWidth: 260 }}>{unit.lease_reference}</span>
                </div>
              )}
              {unit.lease_status_note && (
                <div style={{ marginTop: 4, padding: "8px 10px", background: "var(--clg-surface-subtle)", borderRadius: "var(--clg-radius-sm)", fontSize: 11.5, color: "var(--clg-scarlet)" }}>
                  {unit.lease_status_note}
                </div>
              )}
            </div>
          </Section>
          <Section title="Devices (ELD / gateway / sensors)">
            <UnitDevicesCard unitId={unitId} />
          </Section>
          {canViewAssetLifecycle && unit.ownership === "owned" && (
            <Section title="Asset lifecycle">
              <AssetLifecycleCard unitNumber={unit.number} />
            </Section>
          )}
        </div>
      )}

      {tab === "documents" && <UnitDocumentsPanel unitId={unitId} />}

      {tab === "inventory" && <UnitInventoryPanel unitId={unitId} />}

      {tab === "compliance" && (
        <div>
          <Section title="Filed inspections">
            <UnitInspectionsPanel key={inspectionsKey} unitId={unitId} unitNumber={unit.number} />
          </Section>
          <Section title="Open DVIR defects & recent fault codes">
            {openDefects.length === 0 && recentFaults.length === 0 ? (
              <div style={{ padding: "12px 0", color: "var(--clg-text-muted)", fontSize: 13 }}>Nothing outstanding.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
                {openDefects.map((d) => (
                  <div key={d.id} style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{d.defect_type}</span>
                    <span style={{ color: "var(--clg-text-muted)" }}>{new Date(d.created_at).toLocaleDateString()}</span>
                  </div>
                ))}
                {recentFaults.map((f) => (
                  <div key={f.id} style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{f.dtc_code}{f.dtc_description ? ` — ${f.dtc_description}` : ""}</span>
                    <span style={{ color: "var(--clg-text-muted)" }}>{f.samsara_reading_time ? new Date(f.samsara_reading_time).toLocaleDateString() : "—"}</span>
                  </div>
                ))}
              </div>
            )}
          </Section>
          <Section title="Driver check-in / check-out log">
            <UnitCheckinsPanel unitId={unitId} />
          </Section>
          <FaultCodeNotifyPanel unit={unit} openDefects={openDefects} recentFaults={recentFaults} />
        </div>
      )}
    </div>
  );
}
