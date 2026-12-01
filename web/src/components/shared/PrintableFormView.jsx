import { useRef, useState } from "react";
import { Printer, ExternalLink } from "lucide-react";
import { Button } from "../../ds";

// A filed inspection shown as its full paper-style form, with Print / Save as PDF. Rendered in an
// iframe from the same HTML that prints, so the preview is exactly the printed page and the app's
// own styles can't leak into it. `fileName` is the suggested PDF name (also the document <title>).
export default function PrintableFormView({ html, fileName, title, onPopout, height = 760 }) {
  const frameRef = useRef(null);
  const [printing, setPrinting] = useState(false);

  const printHere = () => {
    const w = frameRef.current?.contentWindow;
    if (!w) return onPopout();
    setPrinting(true);
    // The save-as-PDF dialog names the file after the page title; set it on this page too
    // (browsers differ on whether they read the frame's or the top page's title) and restore it.
    const previousTitle = document.title;
    document.title = fileName;
    const restore = () => { document.title = previousTitle; setPrinting(false); w.removeEventListener("afterprint", restore); };
    w.addEventListener("afterprint", restore);
    try { w.focus(); w.print(); } catch { restore(); }
    setTimeout(restore, 60000);
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginBottom: 8, flexWrap: "wrap" }}>
        <Button size="sm" variant="outline" onClick={printHere} disabled={printing} iconLeft={<Printer size={14} />}>
          Print / Save as PDF
        </Button>
        <Button size="sm" variant="outline" onClick={onPopout} iconLeft={<ExternalLink size={14} />}>
          Open in new tab
        </Button>
      </div>
      <iframe
        ref={frameRef}
        title={title}
        srcDoc={html}
        style={{ width: "100%", height, border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)", background: "#fff" }}
      />
    </div>
  );
}
