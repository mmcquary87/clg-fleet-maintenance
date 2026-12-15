import { useState } from "react";
import { Alert, Button } from "../../ds";
import { useVendorDuplicates } from "../../hooks/useVendorSpend";

// Vendors page (admins): vendors that look like the same shop under different spellings ("River City Truck Center" / "River City",
// "loves" / "Love's"), which splits that shop's spend across cards. Pick the name to keep, untick any that aren't really the same
// shop, then Merge: their work orders move to the kept vendor and the other entries are deleted. Suggestions only -- nothing merges
// on its own, and a merge can't be undone.
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString();

function Group({ group, onMerge }) {
  const vendors = group.vendors;
  const [keep, setKeep] = useState(vendors[0].id);
  const [include, setInclude] = useState(() => new Set(vendors.map((v) => v.id)));
  const [busy, setBusy] = useState(false);
  const merging = vendors.filter((v) => v.id !== keep && include.has(v.id));
  const keptName = vendors.find((v) => v.id === keep)?.name;

  const go = async () => {
    if (!window.confirm(`Merge ${merging.map((v) => `"${v.name}"`).join(", ")} into "${keptName}"? Their work orders move to "${keptName}" and the other names are deleted. This can't be undone.`)) return;
    setBusy(true);
    await onMerge(keep, merging.map((v) => v.id));
    setBusy(false);
  };

  return (
    <div style={{ borderTop: "1px solid var(--clg-border-subtle)", padding: "10px 0" }}>
      {vendors.map((v) => (
        <div key={v.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, padding: "2px 0", flexWrap: "wrap" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 260, cursor: "pointer" }}>
            <input type="radio" name={`keep-${group.match_key}`} checked={keep === v.id} onChange={() => setKeep(v.id)} aria-label={`Keep ${v.name}`} />
            <span style={{ fontWeight: keep === v.id ? 700 : 400, color: "var(--clg-navy)", whiteSpace: "pre" }}>{v.name}</span>
          </label>
          <span style={{ color: "var(--clg-text-muted)", minWidth: 160 }}>{v.work_orders} work orders · {money(v.spend)}</span>
          {keep !== v.id && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--clg-text-muted)", cursor: "pointer" }}>
              <input type="checkbox" checked={include.has(v.id)} onChange={(e) => setInclude((prev) => { const n = new Set(prev); if (e.target.checked) n.add(v.id); else n.delete(v.id); return n; })} />
              same shop
            </label>
          )}
          {keep === v.id && <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--clg-royal)" }}>keep this name</span>}
        </div>
      ))}
      <div style={{ marginTop: 6 }}>
        <Button size="sm" variant="outline" disabled={busy || merging.length === 0} onClick={go}>
          {busy ? "Merging…" : merging.length ? `Merge ${merging.length} into "${keptName}"` : "Nothing selected to merge"}
        </Button>
      </div>
    </div>
  );
}

export default function DuplicateVendorsPanel({ onMerged }) {
  const { groups, merge } = useVendorDuplicates();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState(null);
  if (groups.length === 0) return msg ? <Alert tone={msg.tone} style={{ marginBottom: 16 }}>{msg.text}</Alert> : null;

  const doMerge = async (keep, ids) => {
    const r = await merge(keep, ids);
    setMsg(r.error ? { tone: "critical", text: r.error } : { tone: "success", text: `Merged: ${r.result.work_orders_moved} work orders moved, ${r.result.vendors_removed} duplicate name(s) removed.` });
    if (!r.error) onMerged?.();
  };

  return (
    <div style={{ background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "12px 16px", marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 13 }}>
          <strong style={{ color: "var(--clg-navy)" }}>{groups.length === 1 ? "1 vendor appears" : `${groups.length} vendors appear`} under more than one name</strong>
          <span style={{ color: "var(--clg-text-muted)" }}> — the same shop under different spellings splits its spend. Admins only.</span>
        </div>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} style={{ all: "unset", cursor: "pointer", fontSize: 12.5, fontWeight: 600, color: "var(--clg-royal)" }}>
          {open ? "Hide" : "Review and merge"}
        </button>
      </div>
      {msg && <Alert tone={msg.tone} style={{ marginTop: 8 }}>{msg.text}</Alert>}
      {open && groups.map((g) => <Group key={g.match_key} group={g} onMerge={doMerge} />)}
    </div>
  );
}
