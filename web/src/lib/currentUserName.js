import { supabase } from "./supabaseClient";

// The signed-in user's display name for "who did this" fields (approved_by, author, actor, ...).
// Uses profiles.full_name (set in Settings -> Users) and only falls back to the email when no
// name has been entered yet. Cached per user id so repeated writes don't re-query.
let cached = { id: null, name: null };

export async function getCurrentUserName() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return "Unknown";
  if (cached.id === user.id && cached.name) return cached.name;
  const { data } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  const name = data?.full_name?.trim() || user.email || "Unknown";
  // Only cache a real name -- if it falls back to email, re-check next time (name may be set later).
  cached = data?.full_name?.trim() ? { id: user.id, name } : { id: null, name: null };
  return name;
}
