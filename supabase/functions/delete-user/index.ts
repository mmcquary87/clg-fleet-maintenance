// Fleet Maintenance System — delete a user (Settings → Users → Remove)
//
// For when someone leaves the company. Permanently removes their login (auth.users, and
// their profiles row with it) and signs out any active session. Records they created
// (documents, check-ins, leads, tasks, ...) are kept; the "who did this" pointer on those
// is cleared first by admin_release_user_references().
//
// Guard rails:
//  - admin only (verified server-side from the caller's own JWT, same as invite-user)
//  - you can't delete yourself
//  - you can't delete the last remaining admin
//  - the planning_agent system account can't be deleted from here

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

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
    if (profileErr || callerProfile?.role !== "admin") return json({ error: "Only admins can delete users" }, 403);

    const { userId } = await req.json();
    if (!userId || typeof userId !== "string") return json({ error: "userId is required" }, 400);
    if (userId === caller.id) return json({ error: "You can't delete your own account" }, 400);

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: target, error: targetErr } = await adminClient
      .from("profiles").select("id, role, full_name").eq("id", userId).maybeSingle();
    if (targetErr) throw targetErr;
    if (!target) return json({ error: "User not found" }, 404);
    if (target.role === "planning_agent") return json({ error: "The planning agent is a system account and can't be deleted here" }, 400);

    if (target.role === "admin") {
      const { count, error: countErr } = await adminClient
        .from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin");
      if (countErr) throw countErr;
      if ((count ?? 0) <= 1) return json({ error: "That is the last admin — make someone else an admin first" }, 400);
    }

    const { error: relErr } = await adminClient.rpc("admin_release_user_references", { p_user: userId });
    if (relErr) throw relErr;

    const { error: delErr } = await adminClient.auth.admin.deleteUser(userId);
    if (delErr) throw delErr;

    return json({ deleted: true, userId });
  } catch (err) {
    const message = err instanceof Error
      ? err.message
      : (err && typeof err === "object" && "message" in err)
        ? String((err as { message: unknown }).message)
        : JSON.stringify(err);
    return json({ error: message }, 500);
  }
});
