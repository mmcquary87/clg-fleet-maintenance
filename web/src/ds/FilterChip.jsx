/** Pill toggle for filter rows (status / category / view switches). Active = navy. 40px tall on phones. */
export default function FilterChip({ active = false, onClick, children, style, ...rest }) {
  return (
    <button
      type="button"
      className="clg-filter-chip"
      aria-pressed={active}
      onClick={onClick}
      style={{
        border: "none", cursor: "pointer", borderRadius: "var(--clg-radius-pill)",
        padding: "6px 14px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap",
        background: active ? "var(--clg-navy)" : "var(--clg-surface-subtle)",
        color: active ? "#fff" : "var(--clg-text-body)",
        ...style,
      }}
      {...rest}
    >
      {children}
    </button>
  );
}
