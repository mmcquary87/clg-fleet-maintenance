import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

export function useVendors() {
  const [vendors, setVendors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from("vendors")
      .select("id, name, specialty_category, contact, contact_name, contact_email, phone, address, notes, intacct_vendor_id, created_at, status, do_not_use_reason, street, city, state, zip, website, is_mobile_service, is_24_7, lat, lng, geocode_quality, location_source")
      .order("name", { ascending: true });
    if (err) {
      setError(err.message);
      setVendors([]);
    } else {
      setVendors(data ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { vendors, loading, error, reload: load };
}
