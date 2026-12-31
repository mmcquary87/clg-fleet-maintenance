import { useRef, useState } from "react";
import { Image as ImageIcon, Loader2, Mail, Paperclip, FileText, Trash2, UploadCloud, X } from "lucide-react";
import { Alert } from "../../ds";
import { useIncidentAttachments, attachmentKind } from "../../hooks/useIncidentAttachments";

// Accountability: attach an email (.eml / .msg, or a PDF / screenshot of it), a picture or a PDF to an incident.
// Two modes:
//   * incidentId given -> lists the incident's attachments; files picked are uploaded right away (Edit incident).
//   * no incidentId    -> "staged" mode for Log incident: files are held in `staged` and uploaded by the form after
//                         the incident(s) are saved (see attachFiles in useIncidentAttachments).
export const ATTACH_ACCEPT = "image/*,application/pdf,.eml,.msg,message/rfc822";
const MAX_BYTES = 15 * 1024 * 1024;
const KIND_ICON = { email: Mail, photo: ImageIcon, document: FileText };
const size = (n) => (n == null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const label = { fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" };

function Picker({ onFiles, busy }) {
  const ref = useRef(null);
  const [over, setOver] = useState(false);
  return (
    <div
      role="button" tabIndex={0}
      onClick={() => ref.current?.click()}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ref.current?.click(); } }}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles([...(e.dataTransfer.files ?? [])]); }}
      style={{
        display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", cursor: "pointer",
        border: `1.5px dashed ${over ? "var(--clg-royal)" : "var(--clg-border-default)"}`, borderRadius: "var(--clg-radius-md)",
        background: over ? "var(--clg-surface-subtle)" : "var(--clg-surface-card)", fontSize: 12.5, color: "var(--clg-text-body)",
      }}>
      <input ref={ref} type="file" multiple accept={ATTACH_ACCEPT} style={{ display: "none" }}
        onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
      {busy ? <Loader2 size={18} className="spin" /> : <UploadCloud size={18} color="var(--clg-cool)" />}
      <span>
        Drop an email, photo or PDF here, or click to choose (on a phone you can take a picture).
        <span style={{ display: "block", fontSize: 11, color: "var(--clg-text-muted)" }}>
          Emails: save as .eml / .msg (drag from Outlook), or attach a PDF or screenshot of it. Up to 15 MB each.
        </span>
      </span>
    </div>
  );
}

function Row({ name, kind, bytes, meta, onOpen, onRemove, busy }) {
  const Icon = KIND_ICON[kind] ?? Paperclip;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderTop: "1px solid var(--clg-border-subtle)", fontSize: 12.5 }}>
      <Icon size={15} color="var(--clg-royal)" />
      {onOpen
        ? <button type="button" onClick={onOpen} style={{ all: "unset", cursor: "pointer", color: "var(--clg-royal)", fontWeight: 600, wordBreak: "break-all" }}>{name}</button>
        : <span style={{ fontWeight: 600, wordBreak: "break-all" }}>{name}</span>}
      <span style={{ color: "var(--clg-text-muted)", fontSize: 11.5 }}>{[size(bytes), meta].filter(Boolean).join(" · ")}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} disabled={busy} aria-label={`Remove ${name}`}
          style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: "var(--clg-text-muted)" }}>
          {busy ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
        </button>
      )}
    </div>
  );
}

function tooBig(files) {
  const big = files.filter((f) => f.size > MAX_BYTES);
  return big.length ? `${big.map((f) => f.name).join(", ")} ${big.length === 1 ? "is" : "are"} over 15 MB.` : null;
}

// Edit incident: live list + upload now.
export function IncidentAttachments({ incidentId, canEdit = true }) {
  const { attachments, loading, error, add, remove, open } = useIncidentAttachments(incidentId);
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState(null);
  const onFiles = async (files) => {
    if (!files.length) return;
    const big = tooBig(files);
    if (big) { setErr(big); return; }
    setBusy("upload"); setErr(null);
    const e = await add(files);
    setBusy(null);
    if (e) setErr(e);
  };
  return (
    <div>
      <div style={{ ...label, marginBottom: 6 }}>Attachments{attachments.length ? ` (${attachments.length})` : ""}</div>
      {(error || err) && <Alert tone="critical" style={{ marginBottom: 8 }} onDismiss={() => setErr(null)}>{err || error}</Alert>}
      {loading ? <Loader2 size={14} className="spin" /> : attachments.length === 0 && !canEdit
        ? <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)" }}>No attachments.</div> : null}
      {attachments.map((a) => (
        <Row key={a.id} name={a.file_name} kind={a.kind} bytes={a.size_bytes}
          meta={[a.uploaded_by_name, new Date(a.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })].filter(Boolean).join(" · ")}
          busy={busy === a.id}
          onOpen={async () => { const e = await open(a); if (e) setErr(e); }}
          onRemove={canEdit ? async () => { setBusy(a.id); const e = await remove(a); setBusy(null); if (e) setErr(e); } : null} />
      ))}
      {canEdit && <div style={{ marginTop: 8 }}><Picker onFiles={onFiles} busy={busy === "upload"} /></div>}
    </div>
  );
}

// Log incident: hold files until the incident is saved.
export function StagedAttachments({ staged, onChange }) {
  const [err, setErr] = useState(null);
  const onFiles = (files) => {
    if (!files.length) return;
    const big = tooBig(files);
    if (big) { setErr(big); return; }
    setErr(null);
    onChange([...staged, ...files]);
  };
  return (
    <div>
      <div style={{ ...label, marginBottom: 6 }}>Attachments{staged.length ? ` (${staged.length})` : ""} — optional</div>
      {err && <Alert tone="critical" style={{ marginBottom: 8 }} onDismiss={() => setErr(null)}>{err}</Alert>}
      {staged.map((f, i) => (
        <div key={`${f.name}-${i}`} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ flex: 1 }}><Row name={f.name} kind={attachmentKind(f)} bytes={f.size} /></div>
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(staged.filter((_, j) => j !== i))}
            style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-text-muted)" }}><X size={14} /></button>
        </div>
      ))}
      <div style={{ marginTop: 8 }}><Picker onFiles={onFiles} /></div>
    </div>
  );
}
