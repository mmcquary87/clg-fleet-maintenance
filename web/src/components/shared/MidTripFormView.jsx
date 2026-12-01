import { useMemo } from "react";
import { midTripFormHtml, midTripFileName, printMidTripForm } from "../../lib/midTripFormHtml";
import PrintableFormView from "./PrintableFormView";

// The filed mid-trip inspection shown as the full paper-style form (every item, pass or fail).
export default function MidTripFormView({ inspection, unitNumber, height = 760 }) {
  const html = useMemo(() => midTripFormHtml(inspection, unitNumber), [inspection, unitNumber]);
  return (
    <PrintableFormView
      html={html}
      fileName={midTripFileName(inspection, unitNumber)}
      title={`Mid-trip inspection form, unit ${unitNumber ?? ""}`}
      onPopout={() => printMidTripForm(inspection, unitNumber)}
      height={height}
    />
  );
}
