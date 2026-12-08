// Fleet Maintenance System — deactivate / reactivate a user (Settings → Users)
//
// Reversible alternative to delete-user: a deactivated user keeps their account, role,
// permissions and history but can't sign in (Supabase "ban"), and their active sessions
// are ended. Reactivating lifts the ban.
//
// Guard rails (same as delete-user): admin only; not yourself; not the planning_agent
// system account; and you can't deactivate the last active admin.

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// ~100 years: Supabase has no "forever" ban, this is the usual stand-in.
const BAN_FOREVER = "876000h";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const callerClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: { user: caller }, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !caller) return json({ error: "Not signed in" }, 401);

    const { data: callerProfile, error: profileErr } = await callerClient
      .from("profiles").select("role").eq("id", caller.id).single();
    if (profileErr || callerProfile?.role !== "admin") return json({ error: "Only admins can deactivate users" }, 403);

    const { userId, active } = await req.json();
    if (!userId || typeof userId !== "string") return json({ error: "userId is required" }, 400);
    if (typeof active !== "boolean") return json({ error: "active (true/false) is required" }, 400);
    if (userId === caller.id) return json({ error: "You can't deactivate your own account" }, 400);

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: target, error: targetErr } = await adminClient
      .from("profiles").select("id, role").eq("id", userId).maybeSingle();
    if (targetErr) throw targetErr;
    if (!target) return json({ error: "User not found" }, 404);

    if (!active) {
      if (target.role === "planning_agent") return json({ error: "The planning agent is a system account and can't be deactivated here" }, 400);
      if (target.role === "admin") {
        // Count admins who can still sign in, excluding this one.
        const { data: admins, error: adminsErr } = await adminClient.from("profiles").select("id").eq("role", "admin");
        if (adminsErr) throw adminsErr;
        const { data: authList, error: authErr } = await adminClient.auth.admin.listUsers({ perPage: 1000 });
        if (authErr) throw authErr;
        const now = Date.now();
        const bannedIds = new Set(authList.users.filter((u) => u.banned_until && new Date(u.banned_until).getTime() > now).map((u) => u.id));
        const otherActiveAdmins = (admins ?? []).filter((a) => a.id !== userId && !bannedIds.has(a.id)).length;
        if (otherActiveAdmins < 1) return json({ error: "That is the last active admin — make someone else an admin first" }, 400);
      }
    }

    const { error: banErr } = await adminClient.auth.admin.updateUserById(userId, { ban_duration: active ? "none" : BAN_FOREVER });
    if (banErr) throw banErr;

    if (!active) {
      const { error: sessErr } = await adminClient.rpc("admin_revoke_user_sessions", { p_user: userId });
      if (sessErr) throw sessErr;
    }

    return json({ updated: true, userId, active });
  } catch (err) {
    const message = err instanceof Error
      ? err.message
      : (err && typeof err === "object" && "message" in err)
        ? String((err as { message: unknown }).message)
        : JSON.stringify(err);
    return json({ error: message }, 500);
  }
});
