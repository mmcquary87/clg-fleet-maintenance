import { useState } from "react";
import { Button } from "../../ds";

// Fleet -> Units side panel: maintenance notes for one unit. Alvys notes (copied hourly from the truck/trailer record in Alvys)
// are read-only here -- change them in Alvys. Notes added here stay in CLG OS; whoever wrote one (or an admin) can mark it done.
const fmt = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const label = { fontSize: 9.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--clg-text-muted)" };

export default function UnitNotesSection({ unit, notes, onAdd, onResolve }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? notes : notes.slice(0, 3);

  const save = async () => {
    if (!draft.trim()) return;
    setBusy(true); setErr(null);
    const e = await onAdd(unit.id, draft);
    setBusy(false);
    if (e) setErr(e); else setDraft("");
  };

  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--clg-border-subtle)" }}>
      <div style={label}>Maintenance notes</div>
      {notes.length === 0 && <div style={{ fontSize: 12, color: "var(--clg-text-muted)", marginTop: 4 }}>No notes on this unit.</div>}
      {shown.map((n) => (
        <div key={n.id} style={{ marginTop: 8, fontSize: 12.5, lineHeight: 1.45 }}>
          <div style={{ color: "var(--clg-text-body)", whiteSpace: "pre-wrap" }}>{n.body}</div>
          <div style={{ fontSize: 11, color: "var(--clg-text-muted)", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span>{n.author || "—"} · {fmt(n.noted_at)} · {n.source === "alvys" ? "from Alvys" : "CLG OS"}</span>
            {n.source === "os" && (
              <button type="button" onClick={() => onResolve(n.id)} style={{ all: "unset", cursor: "pointer", color: "var(--clg-royal)", fontWeight: 600 }}>Mark done</button>
            )}
          </div>
        </div>
      ))}
      {notes.length > 3 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} style={{ all: "unset", cursor: "pointer", fontSize: 11.5, color: "var(--clg-royal)", fontWeight: 600, marginTop: 6 }}>
          {showAll ? "Show fewer" : `Show all ${notes.length} notes`}
        </button>
      )}
      <textarea
        value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} placeholder="Add a maintenance note (e.g. needs kill switch)"
        aria-label={`Add a maintenance note for unit ${unit.number}`}
        style={{ width: "100%", marginTop: 8, padding: "6px 8px", fontSize: 12.5, fontFamily: "inherit", border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)", resize: "vertical", boxSizing: "border-box" }}
      />
      {err && <div style={{ fontSize: 11.5, color: "var(--clg-status-critical)" }}>{err}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
        <Button size="sm" variant="outline" disabled={busy || !draft.trim()} onClick={save}>{busy ? "Saving…" : "Add note"}</Button>
      </div>
    </div>
  );
}
