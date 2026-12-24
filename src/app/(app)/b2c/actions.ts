"use server";

import { after } from "next/server";
import { sendShootingAlerts } from "@/lib/shooting-alerts";
import { revalidatePath } from "next/cache";
import { requireAccess, requireRole, requireUser } from "@/lib/auth";
import { editsLocation, readWhere, sameWhere, whereEditable } from "@/lib/location-edit";
import { b2cFilePath, b2cUploadProblem, deletesB2CFiles, isB2CFileKind, seesB2CFiles, validB2CPath } from "@/lib/b2c-files";
import { AUDIO_MAX_BYTES, checkAudioFile, checkFile, downloadName } from "@/lib/files";
import { b2cSupportChange, b2cSupportCols, b2cTrainerChange } from "@/lib/b2c-assign";
import { askB2CTrainers, b2cTitle, b2cWhen, b2cWhere } from "@/lib/b2c-confirm";
import { esc } from "@/lib/email";
import { isUuid, todayISO } from "@/lib/format";
import { audit, notify, userById } from "@/lib/notify";
import { isSupportRole, SUPPORT, type SupportRole } from "@/lib/phase";
import { db } from "@/lib/supabase";

// The booking team (te.assign) picks a B2C session's trainer, co-facilitator and shadowers on its ticket.
// Every export checks access itself and rebuilds rows from known fields.

type Row = {
  id: string; program: string; cohort: string; session: string; format: string; location: string | null; meeting_link: string | null; delivered: boolean | null; date: string; start_time: string; end_time: string;
  status: string; trainer_id: string | null; trainer_name: string | null; cofacilitator_id: string | null; shadower_ids: string[] | null; backup_ids: string[] | null;
};
const SELECT = "id, program, cohort, session, format, location, meeting_link, delivered, date, start_time, end_time, status, trainer_id, trainer_name, cofacilitator_id, shadower_ids, backup_ids";
type Trainer = { id: string; full_name: string; email: string | null; user_id: string | null; active: boolean };

async function load(id: string) {
  const { data } = await db().from("b2c_sessions").select(SELECT).eq("id", id).maybeSingle();
  return data as Row | null;
}
async function trainers(ids: string[]) {
  if (!ids.length) return new Map<string, Trainer>();
  const { data } = await db().from("trainers").select("id, full_name, email, user_id, active").in("id", ids);
  return new Map(((data ?? []) as Trainer[]).map((t) => [t.id, t]));
}
const recipient = async (t: Trainer | undefined) => (!t ? null : t.user_id ? userById(t.user_id) : t.email ? { id: "", email: t.email, full_name: t.full_name } : null);
const rows = (s: Row, trainer?: string | null): [string, string][] => [
  ["Session", esc(b2cTitle(s))],
  ["When", esc(b2cWhen(s))],
  ["Where", esc(b2cWhere(s))],
  ...(trainer !== undefined ? [["Trainer", esc(trainer ?? "To be assigned")] as [string, string]] : []),
];
function refresh(id: string) {
  revalidatePath(`/b2c/${id}`);
  revalidatePath("/calendar");
  revalidatePath("/me/calendar");
  revalidatePath("/admin/b2c");
}

// Picks, changes or removes the trainer. An upcoming session goes to the new trainer to confirm (emailed now);
// a past one is put on record. The previous trainer of an upcoming session is told.
export async function assignB2CTrainer(fd: FormData): Promise<{ error: string } | { ok: string }> {
  const me = await requireAccess("te.assign");
  const id = String(fd.get("id") ?? "");
  const who = String(fd.get("trainer") ?? "") || null;
  if (!isUuid(id) || (who && !isUuid(who))) return { error: "Choose the trainer again." };
  const s = await load(id);
  if (!s) return { error: "Session not found." };
  const today = todayISO();
  const change = b2cTrainerChange(s, who, today);
  if ("error" in change) return { error: String(change.error) };
  if ("same" in change) return { ok: "Nothing changed." };
  const people = await trainers([who, s.trainer_id].filter((x): x is string => !!x));
  const next = who ? people.get(who) : undefined;
  if (who && (!next || !next.active)) return { error: "That trainer's profile isn't active. Pick another one." };
  let q = db().from("b2c_sessions").update({ ...change.cols, trainer_name: next?.full_name ?? null }).eq("id", id).eq("status", s.status);
  q = s.trainer_id ? q.eq("trainer_id", s.trainer_id) : q.is("trainer_id", null);
  const { data, error } = await q.select("id");
  if (error) return { error: error.message.includes("alone") ? "One person can't have two roles on the same session." : "Couldn't save. Please try again." };
  if (!data?.length) return { error: "This session changed in the meantime. Refresh the page and try again." };
  await audit(me.id, s.trainer_id && who ? "b2c_trainer_changed" : who ? "b2c_trainer_assigned" : "b2c_trainer_removed", null, {
    session: id, title: b2cTitle(s), trainer: next?.full_name ?? null, previous: s.trainer_name ?? null,
  });
  const prev = s.trainer_id ? people.get(s.trainer_id) : undefined;
  if (!change.past && prev) {
    await notify([await recipient(prev)], {
      title: `You're no longer delivering ${b2cTitle(s)}`,
      link: "/me/b2c",
      email: {
        subject: `Change: you're no longer delivering ${b2cTitle(s)}`,
        heading: "You're no longer delivering this session",
        intro: "The booking team assigned this session to another trainer. The slot is free again in your calendar.",
        rows: rows(s),
        next: ["Nothing is needed from you."],
        button: "Open my sessions",
      },
    });
  }
  // the new trainer is emailed to confirm (the same email as after an upload)
  const asked = !change.past && who ? await askB2CTrainers(today).catch((e) => (console.error("[askB2CTrainers]", e), 0)) : 0;
  refresh(id);
  if (!who) return { ok: "The trainer was removed. The session needs a trainer." };
  if (change.past) return { ok: `${next!.full_name} is recorded as the trainer of this session. Nobody was emailed.` };
  return { ok: `${next!.full_name} was assigned${asked ? " and emailed to confirm" : ""}.` };
}

// Sets the co-facilitator, or adds or removes a shadower (same rules and emails as a B2B day).
export async function setB2CSupport(fd: FormData): Promise<{ error: string } | { ok: string }> {
  const me = await requireAccess("te.assign");
  const id = String(fd.get("id") ?? "");
  const role = fd.get("role");
  const op = String(fd.get("op") ?? "set");
  const who = String(fd.get("trainer") ?? "") || null;
  if (!isUuid(id) || !isSupportRole(role) || (who && !isUuid(who)) || !["set", "add", "remove"].includes(op)) return { error: "Choose the person again." };
  const s = await load(id);
  if (!s) return { error: "Session not found." };
  const change = b2cSupportChange(s, role, op as "set" | "add" | "remove", who);
  if ("error" in change) return { error: String(change.error) };
  if (!change.added.length && !change.removed.length) return { ok: "Nothing changed." };
  const { label, verb, doing, role: job } = SUPPORT[role as SupportRole];
  const people = await trainers([...change.added, ...change.removed, ...(s.trainer_id ? [s.trainer_id] : [])]);
  for (const a of change.added) if (!people.get(a)?.active) return { error: `That trainer's profile isn't active, so they can't be the ${label.toLowerCase()}.` };
  const col = role === "shadower" ? "shadower_ids" : "cofacilitator_id";
  let q = db().from("b2c_sessions").update(b2cSupportCols(role as SupportRole, change.now)).eq("id", id).neq("status", "cancelled");
  if (role === "cofacilitator") q = change.was.length ? q.eq(col, change.was[0]) : q.is(col, null);
  const { data, error } = await q.select("id");
  if (error) return { error: error.message.includes("alone") ? "One person can't have two roles on the same session." : "Couldn't save. Please try again." };
  if (!data?.length) return { error: "This session changed in the meantime. Refresh the page and try again." };
  const names = (ids: string[]) => ids.map((x) => people.get(x)?.full_name).filter(Boolean).join(", ");
  for (const a of change.added) await audit(me.id, `b2c_${role}_assigned`, null, { session: id, title: b2cTitle(s), [role as string]: people.get(a)?.full_name });
  for (const r of change.removed) await audit(me.id, `b2c_${role}_removed`, null, { session: id, title: b2cTitle(s), [role as string]: people.get(r)?.full_name });
  const past = s.date < todayISO();
  if (!past) {
    const trainer = s.trainer_id ? (people.get(s.trainer_id)?.full_name ?? s.trainer_name) : s.trainer_name;
    for (const a of change.added)
      await notify([await recipient(people.get(a))], {
        title: `You're ${doing}: ${b2cTitle(s)}`,
        body: b2cWhen(s),
        link: "/me/calendar",
        email: {
          subject: `You're ${doing} ${b2cTitle(s)} on ${b2cWhen(s)}`,
          heading: `You'll ${verb} a B2C session`,
          intro: `You were chosen to <b>${verb}</b> the session below: ${job}`,
          rows: rows(s, trainer),
          next: ["You don't need to confirm. Add it to your calendar, and tell Training Excellence if you can't make it."],
          button: "Open my calendar",
        },
      });
    for (const r of change.removed)
      await notify([await recipient(people.get(r))], {
        title: `You're no longer ${doing}: ${b2cTitle(s)}`,
        link: "/me/calendar",
        email: {
          subject: `You're no longer ${doing} ${b2cTitle(s)}`,
          heading: `You're no longer ${doing} this session`,
          intro: "The slot is free again in your calendar.",
          rows: rows(s),
          next: ["Nothing is needed from you."],
          button: "Open my calendar",
        },
      });
  }
  refresh(id);
  if (past) return { ok: change.added.length ? `${names(change.added)} is recorded as ${label.toLowerCase()} on this session. Nobody was emailed.` : `${names(change.removed)} was removed from the record. Nobody was emailed.` };
  return { ok: change.added.length ? `${names(change.added)} will ${verb} this session and was emailed.` : `${names(change.removed)} was removed and told.` };
}

/* ---------- Files: content shared with the trainer, and the session audio ---------- */

// A one-time upload URL; the browser sends the file straight to storage (skips Vercel's body-size limit).
export async function createB2CUpload(sessionId: string, kind: string, fileName: string): Promise<{ error: string } | { path: string; token: string }> {
  const me = await requireUser();
  if (!isUuid(sessionId) || !isB2CFileKind(kind)) return { error: "Session not found." };
  const s = await load(sessionId);
  if (!s) return { error: "Session not found." };
  const no = b2cUploadProblem(me, s, kind, todayISO());
  if (no) return { error: no };
  const bad = kind === "audio" ? checkAudioFile(fileName) : checkFile(fileName);
  if (bad) return { error: bad };
  const path = b2cFilePath(sessionId, kind, fileName, Date.now());
  const { data, error } = await db().storage.from("materials").createSignedUploadUrl(path);
  if (error) return { error: "Couldn't start the upload. Please try again." };
  return { path, token: data.token };
}

// Saves an uploaded file on the session. New content is announced to the trainer of an upcoming session.
export async function recordB2CFile(sessionId: string, kind: string, path: string, fileName: string, size: number): Promise<{ error: string } | { ok: string }> {
  const me = await requireUser();
  if (!isUuid(sessionId) || !isB2CFileKind(kind)) return { error: "Session not found." };
  const s = await load(sessionId);
  if (!s) return { error: "Session not found." };
  const no = b2cUploadProblem(me, s, kind, todayISO());
  if (no) return { error: no };
  if (!validB2CPath(sessionId, kind, path)) return { error: "Invalid upload." };
  const bytes = Number.isFinite(size) && size > 0 ? Math.round(size) : null;
  if (kind === "audio" && bytes && bytes > AUDIO_MAX_BYTES) return { error: "The audio must be under 500 MB." };
  const name = String(fileName ?? "").slice(0, 200) || path.split("/").pop()!;
  const { error } = await db().from("b2c_materials").insert({ b2c_session_id: sessionId, kind, file_path: path, file_name: name, size_bytes: bytes, uploaded_by: me.id });
  if (error) return { error: "Couldn't save the file. Please try again." };
  await audit(me.id, kind === "audio" ? "b2c_audio_uploaded" : "b2c_content_uploaded", null, { session: sessionId, title: b2cTitle(s), file: name });
  if (kind === "content" && s.trainer_id && s.date >= todayISO() && ["awaiting_trainer", "confirmed"].includes(s.status)) {
    const people = await trainers([s.trainer_id]);
    await notify([await recipient(people.get(s.trainer_id))], {
      title: `New content for ${b2cTitle(s)}`,
      body: name,
      link: `/b2c/${sessionId}`,
      email: {
        subject: `New content for ${b2cTitle(s)} on ${b2cWhen(s)}: ${name}`,
        heading: "New content for your session",
        intro: `The booking team shared new content for your session: <b>${esc(name)}</b>.`,
        rows: rows(s),
        next: ["Open the session to download it, and review it before the session."],
        button: "Open the session",
      },
    });
  }
  refresh(sessionId);
  return { ok: `Uploaded ${name}.` };
}

// A short-lived download link for one file of a session (the team, or the session's own trainer).
export async function b2cFileLink(id: string): Promise<{ error: string } | { url: string }> {
  const me = await requireUser();
  if (!isUuid(id)) return { error: "File not found." };
  const { data } = await db().from("b2c_materials").select("file_path, file_name, b2c_sessions(trainer_id)").eq("id", id).maybeSingle();
  const f = data as unknown as { file_path: string; file_name: string; b2c_sessions: { trainer_id: string | null } | null } | null;
  if (!f?.b2c_sessions || !seesB2CFiles(me, f.b2c_sessions)) return { error: "File not found." };
  const { data: link, error } = await db().storage.from("materials").createSignedUrl(f.file_path, 300, { download: downloadName(f.file_name, f.file_path) });
  if (error || !link) return { error: "Couldn't open the file. Please try again." };
  return { url: link.signedUrl };
}

export async function deleteB2CFile(fd: FormData): Promise<{ error: string } | { ok: string }> {
  const me = await requireUser();
  if (!deletesB2CFiles(me)) return { error: "Only the booking team removes files." };
  const id = String(fd.get("id") ?? "");
  if (!isUuid(id)) return { error: "File not found." };
  const { data } = await db().from("b2c_materials").select("file_path, file_name, kind, b2c_session_id").eq("id", id).maybeSingle();
  const f = data as { file_path: string; file_name: string; kind: string; b2c_session_id: string } | null;
  if (!f) return { error: "That file was already removed." };
  await db().storage.from("materials").remove([f.file_path]);
  await db().from("b2c_materials").delete().eq("id", id);
  await audit(me.id, f.kind === "audio" ? "b2c_audio_removed" : "b2c_content_removed", null, { session: f.b2c_session_id, file: f.file_name });
  refresh(f.b2c_session_id);
  return { ok: `Removed ${f.file_name}.` };
}

/* ---------- Location and Zoom link ---------- */

// The location and Zoom link of a session, or of every upcoming session of its cohort ("all").
// Its trainer, co-facilitator and shadowers are told by email.
export async function setB2CLocation(fd: FormData): Promise<{ error: string } | { ok: string }> {
  after(sendShootingAlerts); // a day with a shooting booked warns the shooting crew at once
  const me = await requireRole("admin", "approver", "operations");
  if (!editsLocation(me)) return { error: "You can't change the location." };
  const id = String(fd.get("id") ?? "");
  if (!isUuid(id)) return { error: "Session not found." };
  const where = readWhere(fd.get("location"), fd.get("meeting_link"));
  if ("error" in where) return where;
  const s = await load(id);
  if (!s) return { error: "Session not found." };
  const today = todayISO();
  let list = [s];
  if (fd.get("scope") === "all") {
    const { data } = await db().from("b2c_sessions").select(SELECT).eq("program", s.program).eq("cohort", s.cohort).order("date");
    list = (data ?? []) as Row[];
  }
  list = list.filter((x) => whereEditable(x, today) && !sameWhere(x, where));
  if (!list.length) return whereEditable(s, today) ? { ok: "Nothing changed." } : { error: "Only upcoming sessions that aren't delivered can be changed." };
  const { data: saved, error } = await db()
    .from("b2c_sessions")
    .update({ location: where.location, meeting_link: where.meeting_link })
    .in("id", list.map((x) => x.id))
    .neq("status", "cancelled")
    .select("id");
  if (error) return { error: "Couldn't save. Please try again." };
  const done = list.filter((x) => saved?.some((r) => r.id === x.id));
  for (const x of done)
    await audit(me.id, "b2c_location_changed", null, { session: x.id, title: b2cTitle(x), from: x.location, to: where.location, link_from: x.meeting_link, link_to: where.meeting_link });
  const byPerson = new Map<string, Row[]>();
  for (const x of done) for (const t of [x.trainer_id, x.cofacilitator_id, ...(x.shadower_ids ?? []), ...(x.backup_ids ?? [])]) if (t) byPerson.set(t, [...(byPerson.get(t) ?? []), x]);
  const people = await trainers([...byPerson.keys()]);
  for (const [tid, xs] of byPerson) {
    const shown = { ...xs[0], location: where.location, meeting_link: where.meeting_link };
    await notify([await recipient(people.get(tid))], {
      title: `New location for ${b2cTitle(xs[0])}${xs.length > 1 ? ` and ${xs.length - 1} more session${xs.length > 2 ? "s" : ""}` : ""}`,
      body: b2cWhere(shown),
      link: xs[0].trainer_id === tid ? `/b2c/${xs[0].id}` : "/me/calendar",
      email: {
        subject: `Location update: ${xs[0].program} ${xs[0].cohort}${xs.length > 1 ? ` (${xs.length} sessions)` : ` on ${b2cWhen(xs[0])}`}`,
        heading: "Where your session happens has changed",
        intro: `The location${where.meeting_link ? " and Zoom link" : ""} of the session${xs.length > 1 ? "s" : ""} below ${xs.length > 1 ? "were" : "was"} updated.`,
        rows: [
          ["Session" + (xs.length > 1 ? "s" : ""), xs.map((x) => esc(`${b2cTitle(x)} · ${b2cWhen(x)}`)).join("<br>")],
          ["Where", esc(b2cWhere(shown))],
          ...(where.meeting_link ? [["Zoom link", `<a href="${esc(where.meeting_link)}">${esc(where.meeting_link)}</a>`] as [string, string]] : []),
        ],
        next: ["Nothing else changed. Plan to be there (or join the link) at the usual time."],
        button: "Open my calendar",
      },
    });
  }
  for (const x of done) refresh(x.id);
  return { ok: `Saved for ${done.length} session${done.length > 1 ? "s" : ""}${byPerson.size ? ". The trainers on them were told" : ""}.` };
}
