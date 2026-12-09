import { useIsMobile } from "../hooks/useIsMobile";
import Select from "./Select";

/** Dense operational table: uppercase head, hairline rows, tabular numerals.
 * Pass sortBy/sortDir + onSort(key) to make columns with a `.key` clickable
 * for sorting (columns without a key, or with sortable: false, stay static).
 * A column may carry a `filter` node (an input/select); if any column does, a
 * second header row renders those controls under the labels.
 *
 * Phones: the table always sits in a horizontal-scroll container, so a wide table scrolls
 * itself and never widens the page. Pass mobile="cards" to instead render each row as a
 * stacked card below 720px: title = the column marked `primary` (else the first labelled
 * column that isn't "#"); columns with an empty label (e.g. a row's "Open" link) become the
 * card's action line; sorting becomes a "Sort by" select and column filters stack above.
 */
export default function Table({ columns = [], rows = [], zebra = true, style, sortBy, sortDir, onSort, mobile = "scroll", ...rest }) {
  const isMobile = useIsMobile();
  if (isMobile && mobile === "cards") {
    return <CardList columns={columns} rows={rows} zebra={zebra} sortBy={sortBy} sortDir={sortDir} onSort={onSort} style={style} {...rest} />;
  }
  return (
    <div style={{ overflowX: "auto", maxWidth: "100%", minWidth: 0 }}>
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--clg-size-small)", ...style }} {...rest}>
      <thead>
        <tr>
          {columns.map((c) => {
            const sortable = typeof onSort === "function" && !!c.key && c.sortable !== false;
            const active = sortable && sortBy === c.key;
            return (
              <th
                key={c.key || c}
                onClick={sortable ? () => onSort(c.key) : undefined}
                style={{
                  textAlign: c.align || "left", padding: "10px 12px", fontFamily: "var(--clg-font-heading)",
                  fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase",
                  color: "var(--clg-text-brand)",
                  opacity: sortable && !active ? 0.75 : 1,
                  borderBottom: "2px solid var(--clg-border-default)", whiteSpace: "nowrap",
                  cursor: sortable ? "pointer" : undefined, userSelect: sortable ? "none" : undefined,
                }}
              >
                {c.label ?? c}{active ? (sortDir === "asc" ? " ▲" : " ▼") : ""}
              </th>
            );
          })}
        </tr>
        {columns.some((c) => c && c.filter) && (
          <tr>
            {columns.map((c) => (
              <th key={"f-" + (c.key || c)} style={{ padding: "0 12px 8px", textAlign: "left", fontWeight: 400, verticalAlign: "top", borderBottom: "1px solid var(--clg-border-subtle)" }}>
                {c.filter ?? null}
              </th>
            ))}
          </tr>
        )}
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} style={{ background: zebra && i % 2 ? "var(--clg-surface-subtle)" : "transparent" }}>
            {columns.map((c) => (
              <td key={(c.key || c) + i} style={{
                padding: "11px 12px", textAlign: c.align || "left", borderBottom: "1px solid var(--clg-border-subtle)",
                color: "var(--clg-text-body)", fontVariantNumeric: c.align === "right" ? "tabular-nums" : undefined,
              }}>
                {r[c.key || c]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

const hasValue = (v) => v !== null && v !== undefined && v !== false && v !== "";

// Phone layout for mobile="cards": one stacked card per row.
function CardList({ columns, rows, zebra, sortBy, sortDir, onSort, style, ...rest }) {
  const cols = columns.map((c) => (typeof c === "string" ? { key: c, label: c } : c));
  const keyOf = (c) => c.key || c.label;
  const labelled = cols.filter((c) => c.label);
  const titleCol = cols.find((c) => c.primary) ?? labelled.find((c) => c.label !== "#") ?? cols[0];
  const actionCols = cols.filter((c) => !c.label && c !== titleCol);
  const fieldCols = cols.filter((c) => c.label && c !== titleCol);
  const sortable = typeof onSort === "function" ? cols.filter((c) => c.key && c.label && c.sortable !== false) : [];
  const filters = cols.filter((c) => c.filter);

  return (
    <div style={{ width: "100%", ...style }} {...rest}>
      {(sortable.length > 0 || filters.length > 0) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 12 }}>
          {filters.map((c) => (
            <div key={"f-" + keyOf(c)}>
              <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 4 }}>{c.label}</div>
              {c.filter}
            </div>
          ))}
          {sortable.length > 0 && (
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-brand)", whiteSpace: "nowrap" }}>Sort by</span>
              <Select
                aria-label="Sort by"
                value={sortBy ?? ""}
                onChange={(e) => { if (e.target.value && e.target.value !== sortBy) onSort(e.target.value); }}
                options={sortable.map((c) => ({ value: c.key, label: c.label }))}
              />
              <button
                type="button" aria-label={sortDir === "asc" ? "Ascending, tap for descending" : "Descending, tap for ascending"}
                onClick={() => sortBy && onSort(sortBy)}
                style={{ minWidth: 44, height: 44, flexShrink: 0, border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)", background: "var(--clg-surface-page)", cursor: "pointer", color: "var(--clg-text-brand)", fontWeight: 700 }}
              >
                {sortDir === "asc" ? "▲" : "▼"}
              </button>
            </div>
          )}
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} style={{ padding: "12px 14px", borderBottom: "1px solid var(--clg-border-subtle)", background: zebra && i % 2 ? "var(--clg-surface-subtle)" : "transparent" }}>
          {titleCol && hasValue(r[keyOf(titleCol)]) && (
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 14.5, color: "var(--clg-text-heading)", marginBottom: 6 }}>{r[keyOf(titleCol)]}</div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "minmax(84px, 38%) 1fr", gap: "5px 12px", alignItems: "baseline", fontSize: 13 }}>
            {fieldCols.filter((c) => hasValue(r[keyOf(c)])).map((c) => (
              <div key={keyOf(c)} style={{ display: "contents" }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>{c.label}</div>
                <div style={{ minWidth: 0, overflowWrap: "anywhere", color: "var(--clg-text-body)" }}>{r[keyOf(c)]}</div>
              </div>
            ))}
          </div>
          {actionCols.some((c) => hasValue(r[keyOf(c)])) && (
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
              {actionCols.map((c) => <span key={keyOf(c)}>{r[keyOf(c)]}</span>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
