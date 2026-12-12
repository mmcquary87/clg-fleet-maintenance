import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { Alert, Button, Card, Eyebrow, Input, Select, Toggle } from "../../ds";
import { useBrainAccess, useBrainAdmin } from "../../hooks/useBrain";

// Settings > Company Brain. Visible only to the Brain owner (the database refuses everyone else anyway). Every change
// here is an audited database function (brain_audit_log): who changed what, and when.
const PANELS = [
  ["page", "Page"], ["brief", "Brief"], ["dispatch_fleet", "Dispatch & Fleet"], ["brokerage", "Brokerage"],
  ["customers", "Customers"], ["finance", "Finance"], ["safety_people", "Safety & People"], ["maintenance", "Maintenance"],
];
const ENTITIES = [["clg_transportation", "CLG Transportation"], ["capital_logistics_group", "Capital Logistics Group"]];
const small = { fontSize: 12, color: "var(--clg-text-muted)" };

function Section({ title, children, note }) {
  return (
    <div style={{ marginTop: 18 }}>
      <Eyebrow tone="brand">{title}</Eyebrow>
      {note && <p style={{ ...small, margin: "4px 0 10px", maxWidth: 680 }}>{note}</p>}
      {children}
    </div>
  );
}

export default function BrainSettingsPanel({ userId }) {
  const access = useBrainAccess(userId);
  if (!access?.is_owner) return null;
  return <Inner />;
}

function Inner() {
  const a = useBrainAdmin();
  const [msg, setMsg] = useState(null);
  const [entity, setEntity] = useState("clg_transportation");
  const [addUser, setAddUser] = useState("");
  const [exKind, setExKind] = useState("driver");
  const [exName, setExName] = useState("");
  const [busy, setBusy] = useState(false);

  const act = async (fn) => { setBusy(true); setMsg(null); const err = await fn(); setBusy(false); if (err) setMsg(err); };

  const withAccess = a.users.filter((u) => u.is_owner || Object.values(u.access ?? {}).some(Boolean));
  const without = a.users.filter((u) => !withAccess.includes(u));
  const list = useMemo(() => a.customers.filter((c) => c.entity === entity), [a.customers, entity]);
  const ordered = useMemo(() => [...list].sort((x, y) => (x.sort_order ?? 1e9) - (y.sort_order ?? 1e9)), [list]);

  const move = (i, d) => {
    const ids = ordered.map((c) => c.customer_id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    act(() => a.reorder(entity, ids));
  };

  return (
    <Card>
      <Eyebrow tone="brand">Company Brain</Eyebrow>
      <p style={{ ...small, margin: "4px 0 0", maxWidth: 680 }}>
        Version 1 is owner-only. Add a person and switch on the panels they may see; they also need "Page" to open it. Changes are logged.
      </p>
      {(msg || a.error) && <Alert tone="critical" style={{ marginTop: 10 }}>{msg || a.error}</Alert>}

      <Section title="Users">
        {withAccess.map((u) => (
          <div key={u.user_id} style={{ padding: "10px 0", borderTop: "1px solid var(--clg-border, #E1E5EC)" }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{u.full_name || u.email} {u.is_owner && <span style={small}>· owner (sees everything)</span>}</div>
            {!u.is_owner && (
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 6 }}>
                {PANELS.map(([k, name]) => (
                  <Toggle key={k} label={name} checked={!!u.access?.[k]} disabled={busy} onChange={(v) => act(() => a.setAccess(u.user_id, k, v))} />
                ))}
              </div>
            )}
          </div>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
          <Select value={addUser} onChange={(e) => setAddUser(e.target.value)} aria-label="Add a user" style={{ minWidth: 220 }}>
            <option value="">Add a user…</option>
            {without.map((u) => <option key={u.user_id} value={u.user_id}>{u.full_name || u.email} ({u.role})</option>)}
          </Select>
          <Button size="sm" disabled={!addUser || busy} onClick={() => act(async () => { const e = await a.setAccess(addUser, "page", true); if (!e) setAddUser(""); return e; })}>Give page access</Button>
        </div>
      </Section>

      <Section title="Customers" note="Choose which customers appear on the dashboard and which count as Top customers. Customers are matched by name. The Capital Logistics Group list grows as its customers come into Alvys; new names are added switched off, at 6:30 AM on weekdays or when you press Refresh customer list.">
        <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => a.syncCustomers())}>Refresh customer list</Button>
          {ENTITIES.map(([k, name]) => (
            <Button key={k} size="sm" variant={entity === k ? "primary" : "outline"} onClick={() => setEntity(k)}>{name}</Button>
          ))}
        </div>
        {ordered.length === 0 && <div style={small}>No customers for this entity yet.</div>}
        <div style={{ maxHeight: 420, overflowY: "auto" }}>
          {ordered.map((c, i) => (
            <div key={c.customer_id} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid var(--clg-border, #E1E5EC)" }}>
              <div style={{ flex: "1 1 200px", fontSize: 13.5, minWidth: 0, overflowWrap: "anywhere" }}>{c.display_name}</div>
              <Toggle label="On dashboard" checked={c.on_dashboard} disabled={busy} onChange={(v) => act(() => a.setCustomer(c, v, v && c.is_top))} />
              <Toggle label="Top customer" checked={c.is_top} disabled={busy || !c.on_dashboard} onChange={(v) => act(() => a.setCustomer(c, c.on_dashboard, v))} />
              <span style={{ display: "inline-flex", gap: 4 }}>
                <Button size="sm" variant="outline" aria-label={`Move ${c.display_name} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></Button>
                <Button size="sm" variant="outline" aria-label={`Move ${c.display_name} down`} disabled={busy || i === ordered.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></Button>
              </span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Names left out of every figure" note="Matched as part of a customer or driver name (not case sensitive). Test customers are always left out.">
        {a.exclusions.map((x) => (
          <div key={x.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0", borderTop: "1px solid var(--clg-border, #E1E5EC)", flexWrap: "wrap" }}>
            <span style={{ fontSize: 13.5, flex: "1 1 200px" }}>{x.pattern} <span style={small}>· {x.kind}{x.note ? ` · ${x.note}` : ""}</span></span>
            <Button size="sm" variant="outline" aria-label={`Remove ${x.pattern}`} disabled={busy} onClick={() => act(() => a.removeExclusion(x.id))}><Trash2 size={14} /></Button>
          </div>
        ))}
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
          <Select value={exKind} onChange={(e) => setExKind(e.target.value)} aria-label="Kind of name" style={{ width: 130 }}>
            <option value="driver">Driver</option>
            <option value="customer">Customer</option>
          </Select>
          <Input value={exName} onChange={(e) => setExName(e.target.value)} placeholder="Name to leave out" aria-label="Name to leave out" style={{ width: 240 }} />
          <Button size="sm" disabled={!exName.trim() || busy} onClick={() => act(async () => { const e = await a.addExclusion(exKind, exName.trim()); if (!e) setExName(""); return e; })}>Add</Button>
        </div>
      </Section>
    </Card>
  );
}
