/** "Nothing here" message for an empty list / table / panel. One look everywhere. */
export default function EmptyState({ children, padding = "24px 20px", style, ...rest }) {
  return (
    <div style={{ padding, textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13, ...style }} {...rest}>
      {children}
    </div>
  );
}
