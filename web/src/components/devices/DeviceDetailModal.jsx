import { useEffect, useState } from "react";
import { X, Loader2 } from "lucide-react";
import { Alert, Button, Input, Select, StatusPill, Table } from "../../ds";
import { KIND_LABEL, KIND_UNIT_TYPE, OFF_UNIT_STATUSES, STATUS_LABEL, STATUS_TONE, fmtDate, fmtDateTime } from "./deviceShared";

const label = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)" };
const textarea = { width: "100%", boxSizing: "border-box", padding: 10, fontFamily: "var(--clg-font-body)", fontSize: 13, border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)", resize: "vertical" };

function Fact({ name, children }) {
  return (
    <div style={{ minWidth: 150 }}>
      <div style={label}>{name}</div>
      <div style={{ fontSize: 14, color: "var(--clg-text-body)", marginTop: 2 }}>{children}</div>
    </div>
  );
}

// Unit number box with the matching units suggested (ELDs: tractors; gateways and sensors: trailers).
export function UnitPicker({ units, kind, value, onChange, id }) {
  const list = units.filter((u) => u.type === KIND_UNIT_TYPE[kind]);
  return (
    <>
      <Input list={`${id}-units`} value={value} onChange={(e) => onChange(e.target.value)} placeholder={`${KIND_UNIT_TYPE[kind]} number`} aria-label={`${KIND_UNIT_TYPE[kind]} number`} />
      <datalist id={`${id}-units`}>{list.map((u) => <option key={u.id} value={u.number} />)}</datalist>
    </>
  );
}
export const findUnit = (units, kind, typed) => units.find((u) => u.type === KIND_UNIT_TYPE[kind] && String(u.number).trim().toLowerCase() === String(typed).trim().toLowerCase());

export default function DeviceDetailModal({ device, units, canManage, actions, loadHistory, onClose }) {
  const [mode, setMode] = useState(null); // null | assign | remove | edit
  const [history, setHistory] = useState({ assignments: [], events: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [unitTyped, setUnitTyped] = useState("");
  const [note, setNote] = useState("");
  const [newStatus, setNewStatus] = useState("in_stock");
  const [location, setLocation] = useState(device.location ?? "");
  const [model, setModel] = useState(device.model ?? "");
  const [status, setStatus] = useState(device.status === "installed" ? "in_stock" : device.status);
  const [notes, setNotes] = useState(device.notes ?? "");

  const refreshHistory = async () => setHistory(await loadHistory(device.id));
  useEffect(() => { refreshHistory(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [device.id, device.status, device.assigned_unit_id]);

  const done = (res) => {
    setBusy(false);
    if (res.error) { setError(res.error); return; }
    setError(null); setMode(null); setUnitTyped(""); setNote("");
  };
  const doAssign = async () => {
    const u = findUnit(units, device.kind, unitTyped);
    if (!u) { setError(`No ${KIND_UNIT_TYPE[device.kind].toLowerCase()} numbered “${unitTyped}”.`); return; }
    setBusy(true); done(await actions.assign(device.id, u.id, note));
  };
  const doRemove = async () => { setBusy(true); done(await actions.unassign(device.id, newStatus, location, note)); };
  const doEdit = async () => { setBusy(true); done(await actions.update(device.id, model, device.status === "installed" ? "installed" : status, location, notes)); };

  const installed = device.status === "installed";
  const mismatch = device.samsara_unit_id && device.samsara_unit_id !== device.assigned_unit_id;
  const histCols = [
    { key: "unit", label: "Unit", primary: true }, { key: "from", label: "Installed" }, { key: "to", label: "Removed" },
    { key: "by", label: "By" }, { key: "note", label: "Note" },
  ];
  const histRows = history.assignments.map((a) => ({
    unit: `${a.unit_number}${a.removed_at ? "" : " (current)"}`, from: fmtDate(a.assigned_at), to: a.removed_at ? fmtDate(a.removed_at) : "—",
    by: a.removed_by && a.removed_at ? `${a.assigned_by ?? "—"} → ${a.removed_by}` : (a.assigned_by ?? "—"), note: [a.note, a.removal_note].filter(Boolean).join(" · ") || "",
  }));

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, .5)", zIndex: 100, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "32px 12px", overflowY: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Device ${device.serial_number}`}
        style={{ background: "var(--clg-surface-card)", borderRadius: "var(--clg-radius-md)", width: "100%", maxWidth: 760, boxShadow: "0 12px 40px rgba(0,0,0,.25)" }}>
        <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--clg-border-subtle)", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <div style={label}>{KIND_LABEL[device.kind]}{device.model ? ` · ${device.model}` : ""}</div>
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 20, color: "var(--clg-navy)", marginTop: 2, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              {device.serial_number} <StatusPill tone={STATUS_TONE[device.status]}>{STATUS_LABEL[device.status]}</StatusPill>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-text-muted)" }}><X size={20} /></button>
        </div>

        <div style={{ padding: "18px 22px" }}>
          {error && <Alert tone="critical" title="That didn’t work" style={{ marginBottom: 14 }} onDismiss={() => setError(null)}>{error}</Alert>}
          {mismatch && (
            <Alert tone="critical" title="Samsara disagrees" style={{ marginBottom: 14 }}>
              Samsara reports this device on unit <strong>{device.samsara_unit_number}</strong>, but CLG OS has it {installed ? <>on unit <strong>{device.unit_number}</strong></> : "not installed"}. Check which is right, then move it here or in Samsara.
            </Alert>
          )}

          <div style={{ display: "flex", gap: 22, flexWrap: "wrap" }}>
            <Fact name="On unit">{installed ? <strong>{device.unit_number}</strong> : "—"}{installed && device.installed_at ? <span style={{ color: "var(--clg-text-muted)" }}> since {fmtDate(device.installed_at)}</span> : null}</Fact>
            {!installed && <Fact name="Location">{device.location || "—"}</Fact>}
            <Fact name="Samsara">{device.samsara_health ?? "—"}{device.samsara_last_seen ? <span style={{ color: "var(--clg-text-muted)" }}> · seen {fmtDateTime(device.samsara_last_seen)}</span> : null}</Fact>
            <Fact name="Added">{fmtDate(device.created_at)}{device.created_by ? ` · ${device.created_by}` : ""}</Fact>
          </div>
          {device.notes && <div style={{ marginTop: 12, fontSize: 13, color: "var(--clg-text-body)" }}><span style={label}>Notes </span>{device.notes}</div>}

          {canManage && (
            <div style={{ marginTop: 18, borderTop: "1px solid var(--clg-border-subtle)", paddingTop: 16 }}>
              {mode === null && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {installed ? (
                    <>
                      <Button size="sm" onClick={() => { setMode("assign"); setError(null); }}>Move to another unit</Button>
                      <Button size="sm" variant="outline" onClick={() => { setMode("remove"); setError(null); }}>Remove from unit</Button>
                    </>
                  ) : !["lost", "retired"].includes(device.status) && <Button size="sm" onClick={() => { setMode("assign"); setError(null); }}>Install on a unit</Button>}
                  <Button size="sm" variant="quiet" onClick={() => { setMode("edit"); setError(null); }}>Edit details</Button>
                </div>
              )}

              {mode === "assign" && (
                <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
                  <div style={label}>{installed ? "Move to" : "Install on"} {KIND_UNIT_TYPE[device.kind].toLowerCase()}</div>
                  <UnitPicker units={units} kind={device.kind} value={unitTyped} onChange={setUnitTyped} id={`assign-${device.id}`} />
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional) — e.g. replaced failed unit" aria-label="Note" />
                  <div style={{ display: "flex", gap: 8 }}>
                    <Button size="sm" disabled={busy || !unitTyped.trim()} onClick={doAssign}>{busy ? "Saving…" : installed ? "Move device" : "Install device"}</Button>
                    <Button size="sm" variant="quiet" onClick={() => setMode(null)}>Cancel</Button>
                  </div>
                </div>
              )}

              {mode === "remove" && (
                <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
                  <div style={label}>Remove from unit {device.unit_number} — it becomes</div>
                  <Select aria-label="New status" value={newStatus} onChange={(e) => setNewStatus(e.target.value)} options={OFF_UNIT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
                  <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Where is it now? (shop, office, with driver…)" aria-label="Location" />
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why was it removed? (optional)" aria-label="Note" />
                  <div style={{ display: "flex", gap: 8 }}>
                    <Button size="sm" disabled={busy} onClick={doRemove}>{busy ? "Saving…" : "Remove device"}</Button>
                    <Button size="sm" variant="quiet" onClick={() => setMode(null)}>Cancel</Button>
                  </div>
                </div>
              )}

              {mode === "edit" && (
                <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
                  <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model" aria-label="Model" />
                  {!installed && (
                    <>
                      <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} options={OFF_UNIT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
                      <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Where is it? (shop, office, with driver…)" aria-label="Location" />
                    </>
                  )}
                  <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Notes" aria-label="Notes" style={textarea} />
                  <div style={{ display: "flex", gap: 8 }}>
                    <Button size="sm" disabled={busy} onClick={doEdit}>{busy ? "Saving…" : "Save"}</Button>
                    <Button size="sm" variant="quiet" onClick={() => setMode(null)}>Cancel</Button>
                  </div>
                </div>
              )}
              {busy && <Loader2 size={14} className="spin" style={{ marginTop: 8 }} />}
            </div>
          )}

          <div style={{ marginTop: 22 }}>
            <div style={{ ...label, color: "var(--clg-text-brand)", marginBottom: 6 }}>Unit history</div>
            {histRows.length === 0 ? <div style={{ fontSize: 13, color: "var(--clg-text-muted)" }}>Never installed on a unit.</div> : <Table mobile="cards" columns={histCols} rows={histRows} />}
          </div>

          <div style={{ marginTop: 22 }}>
            <div style={{ ...label, color: "var(--clg-text-brand)", marginBottom: 6 }}>Activity</div>
            <div style={{ display: "grid", gap: 6 }}>
              {history.events.length === 0 && <div style={{ fontSize: 13, color: "var(--clg-text-muted)" }}>No activity yet.</div>}
              {history.events.map((e) => (
                <div key={e.id} style={{ fontSize: 12.5, color: "var(--clg-text-body)" }}>
                  <span style={{ color: "var(--clg-text-muted)" }}>{fmtDateTime(e.at)} · {e.by_name ?? "—"}</span> — {e.detail ?? e.event}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
