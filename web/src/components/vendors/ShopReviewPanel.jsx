import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Alert, Badge, Button, Input } from "../../ds";
import { usePendingShops, useDuplicateCandidates, setShopStatus, mergeShops, markNotDuplicate, shopAddress } from "../../hooks/useShopDb";

// Repair shop database review queues (admin + maintenance; the server enforces it too):
//   New shops      — shops first seen on a receipt (status pending_review): approve, edit, or mark do-not-use.
//   Possible duplicates — name >= 60% alike in the same city (or no city yet), or the same phone. Never merged on their
//                     own: pick which one to keep (work orders and aliases move to it), or mark them not the same shop.
const card = { background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "12px 16px", marginBottom: 16 };
const row = { padding: "10px 0", borderTop: "1px solid var(--clg-border-subtle)", display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap" };

function ShopLine({ s }) {
  return (
    <div style={{ minWidth: 0, flex: "1 1 240px" }}>
      <div style={{ fontWeight: 700, fontSize: 13, color: "var(--clg-navy)" }}>{s.name}</div>
      <div style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>
        {[shopAddress(s) || "No address yet", s.phone].filter(Boolean).join(" · ")}
        {s.is_mobile_service ? " · Mobile" : ""}
      </div>
    </div>
  );
}

function Section({ title, count, open, onToggle, children }) {
  return (
    <div>
      <button type="button" onClick={onToggle} style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13, color: "var(--clg-navy)", padding: "4px 0" }}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {title}
        <Badge tone={count ? "accent" : "neutral"}>{count}</Badge>
      </button>
      {open && children}
    </div>
  );
}

export default function ShopReviewPanel({ onChanged, onEdit, myName }) {
  const pending = usePendingShops();
  const dupes = useDuplicateCandidates();
  const [openNew, setOpenNew] = useState(false);
  const [openDup, setOpenDup] = useState(false);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const [dnu, setDnu] = useState({}); // shop id -> reason being typed

  const act = async (key, fn) => {
    setBusy(key); setErr(null);
    const e = await fn();
    setBusy(null);
    if (e) setErr(e);
    else { pending.reload(); dupes.reload(); onChanged?.(); }
  };

  if (pending.loading && dupes.loading) return null;
  if (!pending.shops.length && !dupes.pairs.length) return null;

  return (
    <div style={card}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 6 }}>Shop database review</div>
      {err && <Alert tone="critical" style={{ marginBottom: 10 }} onDismiss={() => setErr(null)}>{err}</Alert>}
      <Section title="New shops to review" count={pending.shops.length} open={openNew} onToggle={() => setOpenNew((o) => !o)}>
        <div style={{ fontSize: 12, color: "var(--clg-text-muted)", margin: "2px 0 6px" }}>
          First seen on a receipt. Not offered for breakdowns until approved.
        </div>
        {pending.shops.map((s) => (
          <div key={s.id} style={row}>
            <ShopLine s={s} />
            {dnu[s.id] !== undefined ? (
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <Input value={dnu[s.id]} onChange={(e) => setDnu((d) => ({ ...d, [s.id]: e.target.value }))} placeholder="Why not use this shop?" style={{ width: 220 }} />
                <Button size="sm" variant="secondary" disabled={!dnu[s.id]?.trim() || busy === s.id}
                  onClick={() => act(s.id, () => setShopStatus(s.id, "do_not_use", dnu[s.id].trim()))}>Mark do-not-use</Button>
                <Button size="sm" variant="quiet" onClick={() => setDnu((d) => { const n = { ...d }; delete n[s.id]; return n; })}>Cancel</Button>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 6 }}>
                <Button size="sm" disabled={busy === s.id} onClick={() => act(s.id, () => setShopStatus(s.id, "active"))}>
                  {busy === s.id ? <Loader2 size={14} className="spin" /> : "Approve"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => onEdit?.(s)}>Edit</Button>
                <Button size="sm" variant="quiet" onClick={() => setDnu((d) => ({ ...d, [s.id]: "" }))}>Do not use</Button>
              </div>
            )}
          </div>
        ))}
      </Section>
      <Section title="Possible duplicates" count={dupes.pairs.length} open={openDup} onToggle={() => setOpenDup((o) => !o)}>
        <div style={{ fontSize: 12, color: "var(--clg-text-muted)", margin: "2px 0 6px" }}>
          Merging moves every work order and receipt alias to the shop you keep, fills its blank fields from the other, then deletes the other. Not reversible.
        </div>
        {dupes.pairs.map((p) => (
          <div key={p.id} style={row}>
            <div style={{ flex: "1 1 100%", fontSize: 11.5, color: "var(--clg-text-muted)" }}>
              {p.reason}{p.similarity != null ? ` · names ${Math.round(Number(p.similarity) * 100)}% alike` : ""}
            </div>
            <ShopLine s={p.a} />
            <ShopLine s={p.b} />
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => act(p.id, async () => (await mergeShops(p.a.id, p.b.id)).error)}>Keep first</Button>
              <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => act(p.id, async () => (await mergeShops(p.b.id, p.a.id)).error)}>Keep second</Button>
              <Button size="sm" variant="quiet" disabled={busy === p.id} onClick={() => act(p.id, () => markNotDuplicate(p.id, myName))}>Not the same</Button>
            </div>
          </div>
        ))}
      </Section>
    </div>
  );
}
