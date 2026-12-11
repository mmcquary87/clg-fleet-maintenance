import { useState } from "react";
import { X } from "lucide-react";
import { Alert, Button, Input, Select } from "../../ds";
import { KIND_LABEL, KIND_MODEL_HINT } from "./deviceShared";

const label = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginBottom: 4 };

// Add one device, or receive a batch (paste serials, one per line or separated by commas/spaces).
export default function DeviceAddModal({ initialKind, actions, onClose }) {
  const [batch, setBatch] = useState(false);
  const [kind, setKind] = useState(initialKind && initialKind !== "all" ? initialKind : "eld");
  const [serial, setSerial] = useState("");
  const [serials, setSerials] = useState("");
  const [model, setModel] = useState("");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const parsed = serials.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);

  const save = async () => {
    setBusy(true); setError(null); setResult(null);
    if (batch) {
      const res = await actions.addMany(kind, parsed, model, location);
      setBusy(false);
      if (res.error) { setError(res.error); return; }
      setResult(res.data);
      if (!res.data?.skipped?.length) onClose();
    } else {
      const res = await actions.add(kind, serial, model, location, notes);
      setBusy(false);
      if (res.error) { setError(res.error); return; }
      onClose();
    }
  };

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, .5)", zIndex: 100, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 12px", overflowY: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Add devices"
        style={{ background: "var(--clg-surface-card)", borderRadius: "var(--clg-radius-md)", width: "100%", maxWidth: 520, boxShadow: "0 12px 40px rgba(0,0,0,.25)" }}>
        <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--clg-border-subtle)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 18, color: "var(--clg-navy)" }}>{batch ? "Receive a batch" : "Add a device"}</div>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-text-muted)" }}><X size={20} /></button>
        </div>
        <div style={{ padding: "18px 22px", display: "grid", gap: 12 }}>
          {error && <Alert tone="critical" title="That didn’t work">{error}</Alert>}
          {result?.skipped?.length > 0 && (
            <Alert tone="info" title={`${result.added} added, ${result.skipped.length} skipped`}>Already in the inventory (or invalid): {result.skipped.join(", ")}</Alert>
          )}
          <div>
            <div style={label}>Type</div>
            <Select aria-label="Device type" value={kind} onChange={(e) => setKind(e.target.value)} options={Object.entries(KIND_LABEL).map(([value, text]) => ({ value, label: text }))} />
          </div>
          {batch ? (
            <div>
              <div style={label}>Serial numbers — one per line</div>
              <textarea value={serials} onChange={(e) => setSerials(e.target.value)} rows={6} aria-label="Serial numbers"
                style={{ width: "100%", boxSizing: "border-box", padding: 10, fontFamily: "monospace", fontSize: 13, border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)" }} />
              <div style={{ fontSize: 12, color: "var(--clg-text-muted)", marginTop: 4 }}>{parsed.length} serial{parsed.length === 1 ? "" : "s"} entered</div>
            </div>
          ) : (
            <div>
              <div style={label}>Serial number</div>
              <Input value={serial} onChange={(e) => setSerial(e.target.value)} aria-label="Serial number" placeholder="Printed on the device" />
            </div>
          )}
          <div>
            <div style={label}>Model (optional)</div>
            <Input value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model" placeholder={KIND_MODEL_HINT[kind]} />
          </div>
          <div>
            <div style={label}>Where is it? (optional)</div>
            <Input value={location} onChange={(e) => setLocation(e.target.value)} aria-label="Location" placeholder="Shop, office, with a driver…" />
          </div>
          {!batch && (
            <div>
              <div style={label}>Notes (optional)</div>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" />
            </div>
          )}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Button size="sm" disabled={busy || (batch ? parsed.length === 0 : !serial.trim())} onClick={save}>{busy ? "Saving…" : batch ? `Add ${parsed.length || ""} devices` : "Add device"}</Button>
            <Button size="sm" variant="quiet" onClick={() => { setBatch((b) => !b); setError(null); setResult(null); }}>{batch ? "Add just one" : "Receive a batch instead"}</Button>
          </div>
          <div style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>New devices start in stock. Install one on a unit from its detail panel.</div>
        </div>
      </div>
    </div>
  );
}
