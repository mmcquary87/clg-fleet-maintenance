import { supabase } from "../lib/supabaseClient";

// Find a shop: turn "where is the breakdown?" into { lat, lng, label, quality }.
// 1) geocode-place edge function: a pasted "lat, lng" or a street address (US Census geocoder).
// 2) Cities, highway exits, truck stops, landmarks: OpenStreetMap search from the dispatcher's own browser -- the free
//    OpenStreetMap services refuse calls from Supabase's servers, but answer a person's browser (light use, US only).
export async function locateBreakdown(text) {
  const q = String(text ?? "").trim();
  if (!q) return { error: "Type where the truck is" };
  const { data, error } = await supabase.functions.invoke("geocode-place", { body: { q } });
  if (data?.lat != null) return data;
  try {
    const u = new URL("https://nominatim.openstreetmap.org/search");
    u.searchParams.set("q", q);
    u.searchParams.set("countrycodes", "us");
    u.searchParams.set("format", "json");
    u.searchParams.set("limit", "1");
    const r = await fetch(u, { headers: { "Accept-Language": "en" } });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j) && j[0]) return { lat: Number(j[0].lat), lng: Number(j[0].lon), label: j[0].display_name ?? q, quality: "place" };
    }
  } catch {
    // fall through to the message below
  }
  return { error: data?.error || (error && !String(error.message).includes("non-2xx") ? error.message : null) || "Couldn't find that place. Try the nearest town or exit, or paste a map pin (lat, lng)." };
}
