import Eyebrow from "./Eyebrow";

/** Page title area: eyebrow, 24px title, optional lede, and an optional actions block on the right
 * (search, filters, buttons). On phones the actions drop below the title at full width.
 *   <PageHeader eyebrow="Vendors" title="12 vendors in use" lede="…" actions={<Button/>} />
 * `icon` sits before the title; `ledeMaxWidth` limits the lede's line length. */
export default function PageHeader({ eyebrow, title, lede, icon, actions, ledeMaxWidth = 680, marginBottom = 20, style }) {
  return (
    <div
      className="clg-page-header"
      style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 12, marginBottom, ...style }}
    >
      <div style={{ minWidth: 0 }}>
        {eyebrow && <Eyebrow tone="brand">{eyebrow}</Eyebrow>}
        <h2 style={{ fontSize: "var(--clg-size-h4)", fontWeight: 700, marginTop: 4, ...(icon ? { display: "flex", alignItems: "center", gap: 8 } : null) }}>
          {icon}{title}
        </h2>
        {lede && <p style={{ fontSize: 13.5, color: "var(--clg-text-muted)", marginTop: 6, maxWidth: ledeMaxWidth }}>{lede}</p>}
      </div>
      {actions && <div className="clg-page-header__actions">{actions}</div>}
    </div>
  );
}
