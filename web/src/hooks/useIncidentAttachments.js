import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { getCurrentUserName } from "../lib/currentUserName";

// Accountability: emails, pictures and PDFs attached to a logged incident (private bucket `incident-attachments`).
// One stored file can back several incidents logged on the same coaching call (one row each, same storage_path); the
// stored file is removed only when its last row is deleted.
const BUCKET = "incident-attachments";
const SIGNED_URL_TTL_SECONDS = 300;

export function attachmentKind(file) {
  const name = (file?.name ?? "").toLowerCase();
  const type = file?.type ?? "";
  if (type.startsWith("image/")) return "photo";
  if (type === "message/rfc822" || name.endsWith(".eml") || name.endsWith(".msg")) return "email";
  return "document";
}

// Upload once, attach to every incident in incidentIds. Returns an error message or null.
export async function attachFiles(incidentIds, files, note = null) {
  const ids = (incidentIds ?? []).filter(Boolean);
  if (!ids.length || !files?.length) return null;
  const who = await getCurrentUserName();
  for (const file of files) {
    const safe = file.name.replace(/[^\w.\- ]+/g, "_");
    const path = `${ids[0]}/${crypto.randomUUID()}-${safe}`;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
    if (upErr) return `${file.name}: ${upErr.message}`;
    const rows = ids.map((incident_id) => ({
      incident_id, storage_path: path, file_name: file.name, content_type: file.type || null, size_bytes: file.size,
      kind: attachmentKind(file), note: note || null, uploaded_by_name: who,
    }));
    const { error: insErr } = await supabase.from("incident_attachments").insert(rows);
    if (insErr) { await supabase.storage.from(BUCKET).remove([path]); return `${file.name}: ${insErr.message}`; }
  }
  return null;
}

export function useIncidentAttachments(incidentId) {
  const [attachments, setAttachments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!incidentId) { setAttachments([]); setLoading(false); return; }
    setLoading(true);
    const { data, error: err } = await supabase.from("incident_attachments")
      .select("id, storage_path, file_name, content_type, size_bytes, kind, note, uploaded_by_name, created_at")
      .eq("incident_id", incidentId).order("created_at", { ascending: true });
    setError(err?.message ?? null);
    setAttachments(data ?? []);
    setLoading(false);
  }, [incidentId]);

  useEffect(() => { load(); }, [load]);

  const add = async (files, note) => {
    const err = await attachFiles([incidentId], files, note);
    await load();
    return err;
  };

  const remove = async (a) => {
    const { error: err } = await supabase.from("incident_attachments").delete().eq("id", a.id);
    if (err) return err.message;
    const { count } = await supabase.from("incident_attachments").select("id", { count: "exact", head: true }).eq("storage_path", a.storage_path);
    if (!count) await supabase.storage.from(BUCKET).remove([a.storage_path]);
    await load();
    return null;
  };

  const open = async (a) => {
    const { data, error: err } = await supabase.storage.from(BUCKET).createSignedUrl(a.storage_path, SIGNED_URL_TTL_SECONDS);
    if (err || !data?.signedUrl) return err?.message ?? "Couldn't open the file";
    window.open(data.signedUrl, "_blank", "noopener");
    return null;
  };

  return { attachments, loading, error, reload: load, add, remove, open };
}

// incident_id -> number of attachments, for the paperclip column on the incident list.
export async function attachmentCounts(incidentIds) {
  if (!incidentIds?.length) return {};
  const { data } = await supabase.from("incident_attachments").select("incident_id").in("incident_id", incidentIds);
  const out = {};
  for (const r of data ?? []) out[r.incident_id] = (out[r.incident_id] ?? 0) + 1;
  return out;
}
