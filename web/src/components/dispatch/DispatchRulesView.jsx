import { useState } from "react";
import { Loader2, CheckCircle2 } from "lucide-react";
import { Input, Toggle, StatusPill, Alert } from "../../ds";
import { useDispatchRules } from "../../hooks/useDispatch";
import { getCurrentUserName } from "../../lib/currentUserName";
import { Loading, PageShell, LoadError } from "./dispatchShared";

const SECTIONS = [
  { category: "constant", title: "Planning constants", blurb: "Numbers every Dispatch screen reads. “Proposed” values are placeholders until confirmed." },
  { category: "convention", title: "Conventions", blurb: "How the board is kept (yellow vs blue, :01 times, 23:59 deliveries, …)." },
  { category: "facility", title: "Facility and customer rules", blurb: "One edit here changes the behavior everywhere it's used." },
];

function RuleRow({ rule, canEdit, onSave }) {
  const isNum = rule.value_num !== null && rule.value_num !== undefined;
  const initial = isNum ? String(Number(rule.value_num)) : (rule.value_text ?? "");
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const dirty = draft !== initial && (isNum ? draft.trim() !== "" && !Number.isNaN(Number(draft)) : true);

  const save = async (patch) => {
    setSaving(true);
    setErr(null);
    const e = await onSave(rule.key, patch);
    setSaving(false);
    if (e) setErr(e);
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(200px, 260px) 1fr 130px", gap: 14, padding: "10px 0", borderBottom: "1px solid var(--clg-border-subtle)", alignItems: "start" }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: 13 }}>{rule.label}</div>
        {rule.note && <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginTop: 2 }}>{rule.note}</div>}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        {canEdit ? (
          <>
            <div style={{ flex: isNum ? "0 0 120px" : 1, minWidth: isNum ? 100 : 260 }}>
              <Input
                type={isNum ? "number" : "text"} step="any" value={draft} onChange={(e) => setDraft(e.target.value)}
                aria-label={rule.label} style={{ fontSize: 13, padding: "6px 10px" }}
              />
            </div>
            {isNum && rule.unit && <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>{rule.unit}</span>}
            {dirty && (
              <button
                type="button" disabled={saving} title="Save"
                onClick={() => save(isNum ? { value_num: Number(draft) } : { value_text: draft })}
                style={{ background: "none", border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)", cursor: "pointer", padding: "6px 8px", display: "inline-flex", color: "var(--clg-royal)" }}
              >
                {saving ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}
              </button>
            )}
          </>
        ) : (
          <span style={{ fontSize: 13 }}>{isNum ? `${Number(rule.value_num)}${rule.unit ? ` ${rule.unit}` : ""}` : rule.value_text}</span>
        )}
        {err && <span style={{ fontSize: 12, color: "var(--clg-ruby)" }}>{err}</span>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "flex-end" }}>
        {canEdit ? (
          <Toggle checked={rule.confirmed} disabled={saving} onChange={(next) => save({ confirmed: next })} label={rule.confirmed ? "Confirmed" : "Proposed"} />
        ) : (
          <StatusPill tone={rule.confirmed ? "green" : "pending"}>{rule.confirmed ? "Confirmed" : "Proposed"}</StatusPill>
        )}
      </div>
    </div>
  );
}

// Dispatch > Rules: the one rules library every Dispatch screen reads. Admins edit (RLS enforces it);
// everyone else sees it read-only. Who should own it (Michael only, or ops leads too) is an open decision.
export default function DispatchRulesView({ isAdmin }) {
  const { rows, loading, error, saveRule } = useDispatchRules();
  if (loading) return <Loading label="Loading rules…" />;

  const onSave = async (key, patch) => saveRule(key, patch, await getCurrentUserName());
  const unconfirmed = rows.filter((r) => !r.confirmed && r.category === "constant").length;

  return (
    <PageShell
      eyebrow="Dispatch"
      title="Rules"
      lede="Constants, conventions and facility rules in one place. Change a value here and every Dispatch screen follows — a facility change is one edit, not seven."
    >
      <LoadError error={error} what="the rules" />
      {unconfirmed > 0 && (
        <Alert tone="brand" title={`${unconfirmed} planning constants are still proposed placeholders`} style={{ marginTop: 16 }}>
          They are the open decisions in the Dispatch spec (driver tiers, deadhead, radius, scoring weights…). Edit the value and mark it Confirmed once decided.
        </Alert>
      )}
      {!isAdmin && (
        <div style={{ marginTop: 12, fontSize: 12.5, color: "var(--clg-text-muted)" }}>View only — rules are edited by admins.</div>
      )}
      {SECTIONS.map((s) => {
        const items = rows.filter((r) => r.category === s.category);
        if (items.length === 0) return null;
        return (
          <div key={s.category} style={{ marginTop: 26, maxWidth: 1000 }}>
            <h3 style={{ fontSize: 16 }}>{s.title}</h3>
            <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", margin: "2px 0 6px" }}>{s.blurb}</div>
            {items.map((r) => <RuleRow key={r.key} rule={r} canEdit={isAdmin} onSave={onSave} />)}
          </div>
        );
      })}
    </PageShell>
  );
}
