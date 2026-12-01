import { useMemo, useRef, useState } from "react";
import { Printer, ExternalLink } from "lucide-react";
import { Button } from "../../ds";
import { midTripFormHtml, midTripFileName, printMidTripForm } from "../../lib/midTripFormHtml";

// The filed mid-trip inspection shown as the full paper-style form (every item, pass or
// fail), with Print / Save as PDF. Rendered in an iframe from the same HTML that prints, so
// the preview is exactly the printed page and the app's own styles can't leak into it.
export default function MidTripFormView({ inspection, unitNumber, height = 760 }) {
  const html = useMemo(() => midTripFormHtml(inspection, unitNumber), [inspection, unitNumber]);
  const frameRef = useRef(null);
  const [printing, setPrinting] = useState(false);

  const printHere = () => {
    const w = frameRef.current?.contentWindow;
    if (!w) return printMidTripForm(inspection, unitNumber);
    setPrinting(true);
    // The save-as-PDF dialog names the file after the page title; set it on this page too
    // (browsers differ on whether they read the frame's or the top page's title) and restore it.
    const previousTitle = document.title;
    document.title = midTripFileName(inspection, unitNumber);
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
        <Button size="sm" variant="outline" onClick={() => printMidTripForm(inspection, unitNumber)} iconLeft={<ExternalLink size={14} />}>
          Open in new tab
        </Button>
      </div>
      <iframe
        ref={frameRef}
        title={`Mid-trip inspection form, unit ${unitNumber ?? ""}`}
        srcDoc={html}
        style={{ width: "100%", height, border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)", background: "#fff" }}
      />
    </div>
  );
}
