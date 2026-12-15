import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

const PAGE = 1000;
const SELECT =
  "id, wo_number, status, category, description, complaint, cost, date_opened, date_closed, invoice_ref, po_number, payment_status, " +
  "receipt_path, unit:units(number), lineItems:work_order_line_items(category, cost)";

// Vendor detail: every non-voided work order for one vendor ("none" = no vendor on file). Closed ones are filtered by date_closed
// (the invoice date) to the range; open ones are always included (they're what the vendor is holding right now). Pages through
// the 1,000-row API limit so a big vendor's history is complete.
export function useVendorInvoices(vendorId, range) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const pending = range === undefined; // date filter not ready yet
  const start = range?.start ?? null;
  const end = range?.end ?? null;
  const load = useCallback(async () => {
    if (!vendorId || pending) return;
    setLoading(true);
    const scope = (q) => (vendorId === "none" ? q.is("vendor_id", null) : q.eq("vendor_id", vendorId)).eq("voided", false);
    const all = [];
    let err = null;
    for (let from = 0; ; from += PAGE) {
      let q = scope(supabase.from("work_orders").select(SELECT)).eq("status", "Closed")
        .order("date_closed", { ascending: false }).order("id").range(from, from + PAGE - 1);
      if (start) q = q.gte("date_closed", start);
      if (end) q = q.lte("date_closed", end);
      const { data, error: e } = await q;
      if (e) { err = e; break; }
      all.push(...(data ?? []));
      if ((data ?? []).length < PAGE) break;
    }
    if (!err) {
      const { data, error: e } = await scope(supabase.from("work_orders").select(SELECT)).neq("status", "Closed").order("date_opened", { ascending: false }).limit(PAGE);
      if (e) err = e; else all.unshift(...(data ?? []));
    }
    setError(err ? err.message : null);
    setRows(err ? [] : all);
    setLoading(false);
  }, [vendorId, pending, start, end]);

  useEffect(() => { load(); }, [load]);
  return { rows, loading, error, reload: load };
}
