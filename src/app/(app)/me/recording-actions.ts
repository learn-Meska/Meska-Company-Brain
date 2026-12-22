"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/format";
import { audit } from "@/lib/notify";
import { isRecordKind, recordingFolder, recordingPath, recordingProblem, validRecordingPath, type RecordKind } from "@/lib/recording";
import { db } from "@/lib/supabase";

// The parts of a recording made on a session's page (src/lib/session-recorder.ts). Each export checks again that
// the caller is the session's own trainer or an admin, and that recording has opened.
type Row = { trainer_id: string | null; status: string; date: string; start_time: string; end_time: string; title: string };

async function mine(kind: string, id: string) {
  const me = await requireUser();
  if (!isRecordKind(kind) || !isUuid(id)) return { error: "Session not found." } as const;
  let s: Row | null = null;
  if (kind === "b2b") {
    const { data } = await db().from("bookings").select("trainer_id, status, date, start_time, end_time, program_name, day_number").eq("id", id).maybeSingle();
    const b = data as (Omit<Row, "title"> & { program_name: string; day_number: number }) | null;
    if (b) s = { ...b, title: `${b.program_name} — Day ${b.day_number}` };
  } else {
    const { data } = await db().from("b2c_sessions").select("trainer_id, status, date, start_time, end_time, program, cohort, session").eq("id", id).maybeSingle();
    const b = data as (Omit<Row, "title"> & { program: string; cohort: string; session: string }) | null;
    if (b) s = { ...b, title: `${b.program} ${b.cohort} - ${b.session}` };
  }
  if (!s) return { error: "Session not found." } as const;
  // the main role, so parts still waiting are sent after an admin switches to another view
  const no = recordingProblem({ trainer_id: me.trainer_id, admin: me.real_role === "admin" }, s);
  return no ? ({ error: no } as const) : ({ me, s, kind: kind as RecordKind } as const);
}

export async function createRecordingUpload(kind: string, id: string, ext: string): Promise<{ error: string } | { path: string; token: string }> {
  const r = await mine(kind, id);
  if ("error" in r) return { error: r.error! };
  if (ext !== "webm" && ext !== "m4a") return { error: "Invalid recording." };
  const path = recordingPath(r.kind, id, ext, Date.now());
  const { data, error } = await db().storage.from("materials").createSignedUploadUrl(path);
  if (error) return { error: "Couldn't start the upload." };
  return { path, token: data.token };
}

export async function saveRecording(kind: string, id: string, path: string, fileName: string, size: number): Promise<{ error: string } | { ok: true }> {
  const r = await mine(kind, id);
  if ("error" in r) return { error: r.error! };
  if (!validRecordingPath(r.kind, id, path)) return { error: "Invalid recording." };
  const table = r.kind === "b2b" ? "booking_materials" : "b2c_materials";
  const { data: before } = await db().from(table).select("file_path").like("file_path", `${recordingFolder(r.kind, id)}audio-%-recording.%`);
  const saved = ((before ?? []) as { file_path: string }[]).map((f) => f.file_path);
  if (saved.includes(path)) return { ok: true }; // saved already; only the answer got lost
  const file = { file_path: path, file_name: String(fileName).slice(0, 200), size_bytes: Number.isFinite(size) && size > 0 ? Math.round(size) : null, uploaded_by: r.me.id };
  const { error } = r.kind === "b2b" ? await db().from("booking_materials").insert({ ...file, booking_id: id, kind: "brief" }) : await db().from("b2c_materials").insert({ ...file, b2c_session_id: id, kind: "audio" });
  if (error) return { error: "Couldn't save the recording." };
  // one line in the history for the whole recording, not one per part
  if (!saved.length) {
    if (r.kind === "b2b") await audit(r.me.id, "audio_uploaded", id, { program: r.s.title, recorded: true });
    else await audit(r.me.id, "b2c_audio_uploaded", null, { session: id, title: r.s.title, file: "session recording" });
  }
  revalidatePath(r.kind === "b2b" ? `/me/bookings/${id}` : `/b2c/${id}`);
  if (r.kind === "b2b") revalidatePath(`/bookings/${id}`);
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}
