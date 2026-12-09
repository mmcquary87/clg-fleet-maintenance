import { Loader2 } from "lucide-react";
import { Alert } from "../../ds";

export function Chip({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{
        border: "none", cursor: "pointer", borderRadius: "var(--clg-radius-pill)",
        padding: "6px 14px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap",
        background: active ? "var(--clg-navy)" : "var(--clg-surface-subtle)",
        color: active ? "#fff" : "var(--clg-text-body)",
      }}
    >
      {children}
    </button>
  );
}

export function Loading({ label }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "40px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
      <Loader2 size={16} className="spin" /> {label}
    </div>
  );
}

export function PageShell({ eyebrow, title, lede, children }) {
  return (
    <div style={{ fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", padding: "24px 28px" }}>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--clg-text-brand)" }}>{eyebrow}</div>
      <h2 style={{ fontSize: 24, marginTop: 4 }}>{title}</h2>
      {lede && <div style={{ fontSize: 13, color: "var(--clg-text-muted)", marginTop: 4, maxWidth: 760 }}>{lede}</div>}
      {children}
    </div>
  );
}

export function LoadError({ error, what }) {
  if (!error) return null;
  return <Alert tone="critical" title={`Couldn't load ${what}`} style={{ marginTop: 16 }}>{error}</Alert>;
}

// All dispatch times are Eastern -- that's where the freight is planned.
export function fmtET(d, opts = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) {
  return d ? new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", ...opts }) : "—";
}
export function fmtDay(d) {
  // d is a plain "YYYY-MM-DD" (a calendar day, no time zone)
  return d ? new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "—";
}
