import { STATUS_BANDS } from "../../lib/inspectionDue";

// The summary chips above the Annual and Mid-Trip lists: how many units fall in each next-due band;
// click one to filter the list to it, click again to clear.
export default function StatusBandChips({ counts, active, onToggle }) {
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      {STATUS_BANDS.map((b) => {
        const on = active === b.id;
        return (
          <button
            key={b.id}
            onClick={() => onToggle(b.id)}
            aria-pressed={on}
            style={{
              display: "flex", alignItems: "center", gap: 8, background: on ? "var(--clg-surface-subtle)" : "transparent",
              border: "1px solid " + (on ? b.color : "var(--clg-border-subtle)"),
              borderRadius: "var(--clg-radius-pill)", padding: "8px 16px", cursor: "pointer",
              boxShadow: on ? `inset 0 0 0 2px ${b.color}` : "none",
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: b.color, flexShrink: 0 }} />
            <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 16, color: b.text }}>{counts[b.id] ?? 0}</span>
            <span style={{ fontSize: 12.5, color: "var(--clg-text-body)" }}>{b.label}</span>
          </button>
        );
      })}
    </div>
  );
}
