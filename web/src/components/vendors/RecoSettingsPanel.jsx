import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Alert, Badge, Button, Input } from "../../ds";
import { useRecoSettings } from "../../hooks/useShopDb";

// Admin: the breakdown shop-recommendation settings (spec 4.6). A value still marked "Default" is the starting value
// from the spec, not yet confirmed by the owner — the Find a shop screen shows "Default" next to it too.
const WEIGHT_KEYS = ["distance", "speed", "cost", "experience", "repeat", "recency"];

function SettingRow({ s, onSave }) {
  const isWeights = s.key === "weights";
  const isBool = typeof s.value === "boolean";
  const [val, setVal] = useState(isWeights ? { ...s.value } : String(s.value).replace(/^"|"$/g, ""));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const parsed = () => {
    if (isWeights) return Object.fromEntries(WEIGHT_KEYS.map((k) => [k, Number(val[k]) || 0]));
    if (isBool) return val === "true";
    const n = Number(val);
    return val.trim() !== "" && !Number.isNaN(n) ? n : val.trim();
  };
  const save = async (confirm) => {
    setBusy(true);
    const e = await onSave(s.key, parsed(), confirm);
    setBusy(false);
    setErr(e);
  };
  return (
    <div style={{ padding: "10px 0", borderTop: "1px solid var(--clg-border-subtle)", display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
      <div style={{ flex: "1 1 220px", fontSize: 13 }}>
        {s.label || s.key} {s.status === "pending" ? <Badge tone="neutral">Default</Badge> : <Badge tone="outline">Confirmed</Badge>}
      </div>
      {isWeights ? (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {WEIGHT_KEYS.map((k) => (
            <label key={k} style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>
              {k}<Input value={val[k] ?? ""} onChange={(e) => setVal((v) => ({ ...v, [k]: e.target.value }))} style={{ width: 64 }} />
            </label>
          ))}
        </div>
      ) : isBool ? (
        <select value={val} onChange={(e) => setVal(e.target.value)} style={{ fontSize: 13 }}>
          <option value="false">Off</option><option value="true">On</option>
        </select>
      ) : (
        <Input value={val} onChange={(e) => setVal(e.target.value)} style={{ width: 120 }} />
      )}
      <div style={{ display: "flex", gap: 6 }}>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => save(false)}>Save</Button>
        {s.status === "pending" && <Button size="sm" disabled={busy} onClick={() => save(true)}>Save + confirm</Button>}
      </div>
      {err && <Alert tone="critical" style={{ flex: "1 1 100%" }}>{err}</Alert>}
    </div>
  );
}

export default function RecoSettingsPanel() {
  const { settings, save } = useRecoSettings();
  const [open, setOpen] = useState(false);
  if (!settings.length) return null;
  const pending = settings.filter((s) => s.status === "pending").length;
  return (
    <div style={{ background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "12px 16px", marginBottom: 16 }}>
      <button type="button" onClick={() => setOpen((o) => !o)} style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13, color: "var(--clg-navy)" }}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Breakdown shop recommendation settings
        {pending > 0 && <Badge tone="neutral">{pending} still default</Badge>}
      </button>
      {open && (
        <div style={{ marginTop: 6 }}>
          <div style={{ fontSize: 12, color: "var(--clg-text-muted)", marginBottom: 4 }}>
            Weights are shares of the score and should add up to 1. Online lookup needs a maps account and stays off until one is set up.
          </div>
          {settings.map((s) => <SettingRow key={s.key} s={s} onSave={save} />)}
        </div>
      )}
    </div>
  );
}
