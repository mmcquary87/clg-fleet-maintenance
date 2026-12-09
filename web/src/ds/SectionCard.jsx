import Card from "./Card";

/** A Card with a small uppercase section title and an optional "N items" count on the right. */
export default function SectionCard({ title, count, children, style, ...rest }) {
  return (
    <Card style={{ marginBottom: 16, ...style }} {...rest}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)" }}>{title}</div>
        {count != null && <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>{count} item{count === 1 ? "" : "s"}</div>}
      </div>
      {children}
    </Card>
  );
}
