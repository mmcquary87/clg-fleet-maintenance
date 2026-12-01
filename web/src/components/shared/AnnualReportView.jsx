import { useMemo } from "react";
import { annualReportHtml, annualReportFileName, printAnnualReport } from "../../lib/annualReportHtml";
import PrintableFormView from "./PrintableFormView";

// A filed annual inspection shown as the CLG Annual Vehicle Inspection Report (49 CFR Part 396).
export default function AnnualReportView({ inspection, unitNumber, height = 900 }) {
  const unit = useMemo(() => ({ number: unitNumber }), [unitNumber]);
  const html = useMemo(() => annualReportHtml(inspection, unit), [inspection, unit]);
  return (
    <PrintableFormView
      html={html}
      fileName={annualReportFileName(inspection, unitNumber)}
      title={`Annual inspection report, unit ${unitNumber ?? ""}`}
      onPopout={() => printAnnualReport(inspection, unit)}
      height={height}
    />
  );
}
