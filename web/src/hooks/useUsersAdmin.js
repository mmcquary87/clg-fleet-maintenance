import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Admin-only: lists every user (via the list-users edge function, since
// profiles has no email and auth.users isn't reachable under RLS) and lets
// an admin toggle a user's roster-edit permission.
export function useUsersAdmin() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: fnError } = await supabase.functions.invoke("list-users");
    if (fnError) {
      setError(fnError.message);
      setUsers([]);
    } else if (data?.error) {
      setError(data.error);
      setUsers([]);
    } else {
      setUsers(data.users ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setFullName = async (userId, fullName) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, full_name: fullName } : u)));
    const { data, error: fnError } = await supabase.functions.invoke("update-user-permissions", {
      body: { userId, fullName },
    });
    if (fnError || data?.error) {
      await load(); // revert to server state on failure
      return fnError?.message || data?.error;
    }
    return null;
  };

  const setCanEditRoster = async (userId, canEditRoster) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, can_edit_roster: canEditRoster } : u)));
    const { data, error: fnError } = await supabase.functions.invoke("update-user-permissions", {
      body: { userId, canEditRoster },
    });
    if (fnError || data?.error) {
      await load(); // revert to server state on failure
      return fnError?.message || data?.error;
    }
    return null;
  };

  const setCanVoidWorkOrders = async (userId, canVoidWorkOrders) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, can_void_work_orders: canVoidWorkOrders } : u)));
    const { data, error: fnError } = await supabase.functions.invoke("update-user-permissions", {
      body: { userId, canVoidWorkOrders },
    });
    if (fnError || data?.error) {
      await load(); // revert to server state on failure
      return fnError?.message || data?.error;
    }
    return null;
  };

  const setCanDeleteWorkOrders = async (userId, canDeleteWorkOrders) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, can_delete_work_orders: canDeleteWorkOrders } : u)));
    const { data, error: fnError } = await supabase.functions.invoke("update-user-permissions", {
      body: { userId, canDeleteWorkOrders },
    });
    if (fnError || data?.error) {
      await load(); // revert to server state on failure
      return fnError?.message || data?.error;
    }
    return null;
  };

  const setCanUseMechanicQueue = async (userId, canUseMechanicQueue) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, can_use_mechanic_queue: canUseMechanicQueue } : u)));
    const { data, error: fnError } = await supabase.functions.invoke("update-user-permissions", {
      body: { userId, canUseMechanicQueue },
    });
    if (fnError || data?.error) {
      await load(); // revert to server state on failure
      return fnError?.message || data?.error;
    }
    return null;
  };

  // Deactivate (blocks sign-in, keeps the account) / reactivate. Returns an error string or null.
  const setActive = async (userId, active) => {
    const { data, error: fnError } = await supabase.functions.invoke("set-user-active", { body: { userId, active } });
    if (fnError || data?.error) {
      let msg = data?.error || fnError?.message;
      try { const body = await fnError?.context?.json?.(); if (body?.error) msg = body.error; } catch { /* keep msg */ }
      return msg;
    }
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, is_inactive: !active } : u)));
    return null;
  };

  // Permanently removes the user's login (admin-only edge function). Returns an error string or null.
  const deleteUser = async (userId) => {
    const { data, error: fnError } = await supabase.functions.invoke("delete-user", { body: { userId } });
    if (fnError || data?.error) {
      // supabase-js hides the function's own error body for non-2xx; try to read it.
      let msg = data?.error || fnError?.message;
      try { const body = await fnError?.context?.json?.(); if (body?.error) msg = body.error; } catch { /* keep msg */ }
      return msg;
    }
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    return null;
  };

  return { users, loading, error, reload: load, deleteUser, setActive, setFullName, setCanEditRoster, setCanVoidWorkOrders, setCanDeleteWorkOrders, setCanUseMechanicQueue };
}
