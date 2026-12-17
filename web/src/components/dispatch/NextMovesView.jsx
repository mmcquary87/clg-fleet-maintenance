import { useState } from "react";
import { Copy, Mail, Plus, RefreshCw, Check, Download } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, FilterChip, Input, Page, PageHeader, Select } from "../../ds";
import { useNextMoves } from "../../hooks/useNextMoves";
import { downloadCsv } from "../../lib/exportCsv";

// Dispatch > Next moves. OS proposes the next action and drafts the message; a person reviews, sends (copy / open in
// email) and marks it sent. Nothing here contacts a driver, customer or vendor on its own.
const STATUS_FILTERS = [["open", "To do"], ["sent", "Sent"], ["done", "Done"], ["dismissed", "Dismissed"]];
const AUDIENCE = { driver: "Driver", customer: "Customer", vendor: "Vendor", internal: "Internal" };
const fmt = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const field = { width: "100%", boxSizing: "border-box", font: "inherit", fontSize: 13.5, padding: "8px 10px", border: "1px solid var(--clg-border, #C9D0DC)", borderRadius: 6, background: "#fff" };
const small = { fontSize: 12, color: "var(--clg-text-muted)" };

function MoveCard({ m, onStatus, onSave }) {
  const [draft, setDraft] = useState({ recipient_name: m.recipient_name ?? "", recipient_contact: m.recipient_contact ?? "", subject: m.subject ?? "", body: m.body ?? "" });
  const [msg, setMsg] = useState(null);
  const dirty = draft.recipient_name !== (m.recipient_name ?? "") || draft.recipient_contact !== (m.recipient_contact ?? "") || draft.subject !== (m.subject ?? "") || draft.body !== (m.body ?? "");
  const isEmail = m.channel === "email";
  const copy = async () => { try { await navigator.clipboard.writeText((isEmail && draft.subject ? `Subject: ${draft.subject}\n\n` : "") + draft.body); setMsg("Copied"); } catch { setMsg("Copy failed — select the text and copy it"); } };
  const mailto = `mailto:${encodeURIComponent(draft.recipient_contact)}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;
  const change = async (status) => { const e = await onStatus(m.id, status); setMsg(e); };
  const save = async () => { const e = await onSave(m.id, draft); setMsg(e || "Saved"); };
  return (
    <Card data-testid="move-card" style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
        {m.priority === 1 && <Badge tone="accent">First</Badge>}
        <Badge tone="outline">{AUDIENCE[m.audience]}</Badge>
        <span style={small}>{m.source === "rule" ? "Suggested by OS" : "Added"} {fmt(m.created_at)} ET{m.status === "sent" && m.sent_at ? ` · sent ${fmt(m.sent_at)} by ${m.updated_by}` : ""}</span>
      </div>
      <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 16, color: "var(--clg-navy)" }}>{m.title}</div>
      {m.why && <div style={{ fontSize: 13.5, margin: "4px 0 10px", color: "var(--clg-text-body)" }}>{m.why}</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, marginBottom: 8 }}>
        <label style={small}>To<input style={field} value={draft.recipient_name} onChange={(e) => setDraft({ ...draft, recipient_name: e.target.value })} aria-label="Recipient" /></label>
        <label style={small}>{isEmail ? "Email address" : m.channel === "text" ? "Phone number" : "Contact"}<input style={field} value={draft.recipient_contact} placeholder={isEmail ? "add the email address" : ""} onChange={(e) => setDraft({ ...draft, recipient_contact: e.target.value })} aria-label="Contact" /></label>
        {isEmail && <label style={small}>Subject<input style={field} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} aria-label="Subject" /></label>}
      </div>
      <label style={small}>Message ({m.channel})
        <textarea style={{ ...field, minHeight: 130, resize: "vertical" }} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} aria-label="Message" />
      </label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
        <Button size="sm" variant="secondary" onClick={copy}><Copy size={14} /> Copy message</Button>
        {isEmail && draft.recipient_contact && <a href={mailto} style={{ textDecoration: "none" }}><Button size="sm" variant="outline"><Mail size={14} /> Open in email</Button></a>}
        {dirty && <Button size="sm" variant="outline" onClick={save}>Save changes</Button>}
        {m.status === "open" && <Button size="sm" onClick={() => change("sent")}><Check size={14} /> I sent it</Button>}
        {m.status === "sent" && <Button size="sm" onClick={() => change("done")}>Mark done</Button>}
        {m.status === "open" && <Button size="sm" variant="outline" onClick={() => change("done")}>Done without sending</Button>}
        {m.status === "open" && <Button size="sm" variant="outline" onClick={() => change("dismissed")}>Dismiss</Button>}
        {m.status !== "open" && <Button size="sm" variant="outline" onClick={() => change("open")}>Reopen</Button>}
        {msg && <span style={small}>{msg}</span>}
      </div>
    </Card>
  );
}

function AddForm({ onAdd, onClose }) {
  const [f, setF] = useState({ title: "", audience: "customer", recipient_name: "", channel: "email", subject: "", body: "", priority: 2 });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: k === "priority" ? Number(e.target.value) : e.target.value });
  const submit = async () => { const e = await onAdd(f); if (e) setErr(e); else onClose(); };
  return (
    <Card style={{ marginBottom: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 8 }}>
        <Input placeholder="What needs to happen?" value={f.title} onChange={set("title")} aria-label="Title" />
        <Input placeholder="Who (name)" value={f.recipient_name} onChange={set("recipient_name")} aria-label="Who" />
        <Select value={f.audience} onChange={set("audience")} aria-label="Audience" options={[{ value: "customer", label: "Customer" }, { value: "driver", label: "Driver" }, { value: "vendor", label: "Vendor" }, { value: "internal", label: "Internal" }]} />
        <Select value={f.channel} onChange={set("channel")} aria-label="Channel" options={[{ value: "email", label: "Email" }, { value: "text", label: "Text" }, { value: "teams", label: "Teams" }, { value: "call", label: "Call" }]} />
        <Select value={f.priority} onChange={set("priority")} aria-label="Priority" options={[{ value: 1, label: "Do first" }, { value: 2, label: "Normal" }, { value: 3, label: "Later" }]} />
      </div>
      <textarea style={{ ...field, minHeight: 90, marginTop: 8 }} placeholder="Message draft" value={f.body} onChange={set("body")} aria-label="New message draft" />
      {err && <Alert tone="critical" style={{ marginTop: 8 }}>{err}</Alert>}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}><Button size="sm" disabled={!f.title.trim()} onClick={submit}>Add move</Button><Button size="sm" variant="outline" onClick={onClose}>Cancel</Button></div>
    </Card>
  );
}

export default function NextMovesView() {
  const { moves, loading, error, checking, setStatus, saveDraft, add, checkNow } = useNextMoves();
  const [filter, setFilter] = useState("open");
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState(null);
  const shown = moves.filter((m) => m.status === filter);
  const counts = Object.fromEntries(STATUS_FILTERS.map(([k]) => [k, moves.filter((m) => m.status === k).length]));
  const PRIORITY = { 1: "Do first", 2: "Normal", 3: "Later" };
  const exportMoves = () => {
    downloadCsv(`next-moves-${filter}-${new Date().toISOString().slice(0, 10)}.csv`, shown, [
      { label: "Title", value: (m) => m.title || "" },
      { label: "Kind", value: (m) => (m.kind || "").replace(/_/g, " ") },
      { label: "Source", value: (m) => (m.source === "rule" ? "Suggested by OS" : "Added") },
      { label: "Audience", value: (m) => AUDIENCE[m.audience] || m.audience || "" },
      { label: "Recipient", value: (m) => m.recipient_name || "" },
      { label: "Contact", value: (m) => m.recipient_contact || "" },
      { label: "Channel", value: (m) => m.channel || "" },
      { label: "Priority", value: (m) => PRIORITY[m.priority] || m.priority || "" },
      { label: "Status", value: (m) => m.status || "" },
      { label: "Why", value: (m) => m.why || "" },
      { label: "Created (ET)", value: (m) => fmt(m.created_at) },
    ]);
  };
  return (
    <Page maxWidth={980}>
      <PageHeader
        eyebrow="Dispatch"
        title="Next moves"
        lede="OS suggests the next action and drafts the message. You review it and send it. Nothing is sent to a driver, customer or vendor from here."
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" variant="outline" disabled={checking} onClick={async () => setNote(await checkNow() || "Checked — new suggestions appear below")}><RefreshCw size={14} /> Check now</Button>
            <Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={loading || shown.length === 0} onClick={exportMoves}>Export CSV</Button>
            <Button size="sm" onClick={() => setAdding(true)}><Plus size={14} /> Add a move</Button>
          </div>
        }
      />
      {note && <div style={{ ...small, marginBottom: 8 }}>{note}</div>}
      {error && <Alert tone="critical" style={{ marginBottom: 10 }}>{error}</Alert>}
      {adding && <AddForm onAdd={add} onClose={() => setAdding(false)} />}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }} role="group" aria-label="Status">
        {STATUS_FILTERS.map(([k, label]) => <FilterChip key={k} active={filter === k} onClick={() => setFilter(k)}>{label} ({counts[k]})</FilterChip>)}
      </div>
      {loading ? <div style={small}>Loading…</div> : shown.length === 0 ? (
        <EmptyState>{filter === "open" ? "Nothing waiting. New suggestions show up here and in Teams." : "Nothing here."}</EmptyState>
      ) : shown.map((m) => <MoveCard key={m.id + m.updated_at} m={m} onStatus={setStatus} onSave={saveDraft} />)}
    </Page>
  );
}
