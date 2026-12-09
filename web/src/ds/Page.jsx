/** Standard page container: centered, max width, brand fonts. 28px padding on desktop, 16px on phones
 * (the padding lives in tokens.css as .clg-page so it can change at the phone breakpoint). */
export default function Page({ maxWidth = 1100, children, style, ...rest }) {
  return (
    <div
      className="clg-page"
      style={{ fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", maxWidth, margin: "0 auto", ...style }}
      {...rest}
    >
      {children}
    </div>
  );
}
