"use server";

import { revalidatePath } from "next/cache";
import { requireAccess, requireRole } from "@/lib/auth";
import { db, fetchAll } from "@/lib/supabase";
import { audit } from "@/lib/notify";
import { B2C_STATUS, b2cConfirmState, checkB2CSheet, nameKey, parseB2CCohortSheet, readB2CCohort, sessionKey, type B2CCohortFile, type B2CCohortRow, type B2CPrevious, type B2CRow } from "@/lib/b2c";
import { isUuid } from "@/lib/format";
import { askB2CTrainers } from "@/lib/b2c-confirm";
import { todayISO } from "@/lib/format";
import { readB2CCohortWorkbook, readB2CWorkbook } from "@/lib/b2c-xlsx";

const MAX_BYTES = 4 * 1024 * 1024;

export type B2CCheckResult = {
  error?: string;
  ok?: string;
  // the template matched and every row is valid
  valid?: boolean;
  errors?: string[];
  total?: number;
  fresh?: number;
  updated?: number;
  cohorts?: { program: string; cohort: string; sessions: number; first: string; last: string }[];
  byStatus?: Record<string, number>;
  delivered?: number;
  unmatched?: string[];
  preview?: B2CRow[];
};

// Reads and checks the uploaded file. Nothing is saved.
async function readUpload(fd: FormData): Promise<{ error: string } | { rows: B2CRow[]; errors: string[] }> {
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the B2C Sessions Excel file (.xlsx) first." };
  if (!/\.xlsx$/i.test(file.name)) return { error: "Upload the template as an Excel .xlsx file." };
  if (file.size > MAX_BYTES) return { error: "That file is over 4 MB. Split it into smaller files." };
  const sheet = await readB2CWorkbook(await file.arrayBuffer());
  if (!sheet) return { error: "Couldn't open that file. Save it as an Excel workbook (.xlsx) and try again." };
  return checkB2CSheet(sheet);
}

async function trainerIds(): Promise<Map<string, string>> {
  const { data } = await fetchAll<{ id: string; full_name: string }>((from, to) => db().from("trainers").select("id, full_name").order("id").range(from, to));
  return new Map(data.map((t) => [nameKey(t.full_name), t.id]));
}

// The sessions already uploaded, with their trainer and the trainer's answer.
async function existing(rows: B2CRow[]): Promise<Map<string, B2CPrevious>> {
  const programs = [...new Set(rows.map((r) => r.program))];
  if (!programs.length) return new Map();
  const { data } = await fetchAll<Pick<B2CRow, "program" | "cohort" | "day_number"> & B2CPrevious>((from, to) =>
    db().from("b2c_sessions").select("program, cohort, day_number, trainer_id, status, trainer_asked_at, trainer_responded_at, trainer_comment").in("program", programs).order("id").range(from, to),
  );
  return new Map(data.map((r) => [sessionKey(r), r]));
}

// Step 1: checks the file matches the template and every row is valid, and shows what the upload will do.
export async function checkB2CFile(fd: FormData): Promise<B2CCheckResult> {
  await requireAccess("te.b2c");
  const read = await readUpload(fd);
  if ("error" in read) return { error: read.error };
  const { rows, errors } = read;
  const [ids, have] = await Promise.all([trainerIds(), existing(rows)]);
  const cohorts = new Map<string, { program: string; cohort: string; sessions: number; first: string; last: string }>();
  for (const r of rows) {
    const k = `${r.program}|${r.cohort}`;
    const c = cohorts.get(k) ?? { program: r.program, cohort: r.cohort, sessions: 0, first: r.date, last: r.date };
    c.sessions++;
    if (r.date < c.first) c.first = r.date;
    if (r.date > c.last) c.last = r.date;
    cohorts.set(k, c);
  }
  const byStatus: Record<string, number> = {};
  for (const r of rows) byStatus[B2C_STATUS[r.status]] = (byStatus[B2C_STATUS[r.status]] ?? 0) + 1;
  const updated = rows.filter((r) => have.has(sessionKey(r))).length;
  return {
    valid: errors.length === 0,
    errors: errors.slice(0, 50),
    total: rows.length,
    fresh: rows.length - updated,
    updated,
    cohorts: [...cohorts.values()].sort((a, b) => a.first.localeCompare(b.first)),
    byStatus,
    delivered: rows.filter((r) => r.delivered).length,
    unmatched: [...new Set(rows.map((r) => r.trainer_name).filter((n): n is string => !!n && !ids.has(nameKey(n))))].sort(),
    preview: [...rows].sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time)).slice(0, 8),
  };
}

// Step 2: saves every row of a valid file. A session already uploaded (same Program, Cohort and Day #) is updated.
export async function importB2CFile(fd: FormData): Promise<B2CCheckResult> {
  const me = await requireAccess("te.b2c");
  const read = await readUpload(fd);
  if ("error" in read) return { error: read.error };
  if (read.errors.length) return { error: `The file has ${read.errors.length} problem${read.errors.length > 1 ? "s" : ""}. Check it again and fix them before uploading.` };
  const [ids, have] = await Promise.all([trainerIds(), existing(read.rows)]);
  const now = new Date().toISOString();
  const today = todayISO();
  // rebuilt from known fields only
  const rows = read.rows.map((r) => {
    const trainerId = r.trainer_name ? (ids.get(nameKey(r.trainer_name)) ?? null) : null;
    return {
      program: r.program,
      cohort: r.cohort,
      format: r.format,
      day_number: r.day_number,
      session: r.session,
      date: r.date,
      start_time: r.start_time,
      end_time: r.end_time,
      location: r.location,
      ...(r.meeting_link ? { meeting_link: r.meeting_link } : {}),
      trainer_name: r.trainer_name,
      trainer_id: trainerId,
      // a new trainer on an upcoming session confirms it themselves
      ...b2cConfirmState(r, trainerId, have.get(sessionKey(r)), today),
      delivered: r.delivered,
      imported_by: me.id,
      imported_at: now,
    };
  });
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db().from("b2c_sessions").upsert(rows.slice(i, i + 500), { onConflict: "program,cohort,day_number", defaultToNull: false });
    if (error) {
      console.error("[importB2CFile]", error.message);
      return { error: i ? `Saved ${i} sessions, then the upload stopped. Upload the file again to finish (nothing is duplicated).` : "Couldn't save the sessions. Please try again." };
    }
  }
  const updated = read.rows.filter((r) => have.has(sessionKey(r))).length;
  // the trainers of new assignments are emailed to confirm
  const asked = await askB2CTrainers(today).catch((e) => (console.error("[askB2CTrainers]", e), 0));
  await audit(me.id, "b2c_imported", null, { sessions: rows.length, new: rows.length - updated, updated, asked });
  revalidatePath("/admin/b2c");
  revalidatePath("/calendar");
  revalidatePath("/me/calendar");
  const fresh = rows.length - updated;
  return { ok: `Uploaded ${rows.length} B2C session${rows.length === 1 ? "" : "s"}: ${fresh} new, ${updated} updated. They're on the calendar now.${asked ? ` ${asked} session${asked === 1 ? " was" : "s were"} sent to the trainer${asked === 1 ? "" : "s"} to confirm.` : ""}`, total: rows.length, fresh, updated };
}

// Removes every uploaded session of one cohort, e.g. after uploading the wrong file.
export async function removeB2CCohort(fd: FormData): Promise<{ error?: string; ok?: string }> {
  const me = await requireRole("admin");
  const program = String(fd.get("program") ?? "").trim();
  const cohort = String(fd.get("cohort") ?? "").trim();
  if (!program || !cohort) return { error: "Pick a cohort to remove." };
  // their files go too (the rows cascade with the sessions; storage doesn't)
  const { data: files } = await db().from("b2c_materials").select("file_path, b2c_sessions!inner(program, cohort)").eq("b2c_sessions.program", program).eq("b2c_sessions.cohort", cohort);
  const paths = ((files ?? []) as { file_path: string }[]).map((f) => f.file_path);
  const { data, error } = await db().from("b2c_sessions").delete().eq("program", program).eq("cohort", cohort).select("id");
  if (!error && paths.length) await db().storage.from("materials").remove(paths);
  if (error) return { error: "Couldn't remove it. Please try again." };
  const n = (data ?? []).length;
  if (!n) return { error: "That cohort was already removed." };
  await audit(me.id, "b2c_removed", null, { program, cohort, sessions: n });
  revalidatePath("/admin/b2c");
  revalidatePath("/calendar");
  revalidatePath("/me/calendar");
  return { ok: `Removed ${program} ${cohort} (${n} session${n === 1 ? "" : "s"}).` };
}

// Creates one session straight from the form on /admin/b2c (no sheet). Program + Cohort + Day # must be new.
// A trainer of an upcoming session is emailed to confirm; a past one is put on record as confirmed.
export async function createB2CCohort(fd: FormData): Promise<{ error?: string; ok?: string }> {
  const me = await requireAccess("te.b2c");
  let rows: B2CCohortRow[];
  try {
    const raw = JSON.parse(String(fd.get("sessions") ?? "[]"));
    if (!Array.isArray(raw)) throw new Error();
    rows = raw.map((r) => ({ session: String(r?.session ?? ""), date: String(r?.date ?? ""), start_time: String(r?.start_time ?? ""), end_time: String(r?.end_time ?? ""), trainer: String(r?.trainer ?? ""), format: String(r?.format ?? ""), location: String(r?.location ?? ""), meeting_link: String(r?.meeting_link ?? "") }));
  } catch {
    return { error: "Couldn't read the sessions. Please try again." };
  }
  const read = readB2CCohort(Object.fromEntries(["program", "cohort", "first_day"].map((k) => [k, fd.get(k)])), rows);
  if ("error" in read) return { error: read.error };
  const sessions = read.sessions;
  const { program, cohort } = sessions[0];
  // every trainer picked must be an active profile
  const ids = [...new Set(sessions.map((s) => s.trainer).filter((x): x is string => !!x))];
  if (ids.some((x) => !isUuid(x))) return { error: "Choose the trainers again." };
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: ts } = await db().from("trainers").select("id, full_name, active").in("id", ids);
    for (const t of (ts ?? []) as { id: string; full_name: string; active: boolean }[]) if (t.active) names.set(t.id, t.full_name);
    const off = ids.find((x) => !names.has(x));
    if (off) return { error: "One of the trainers' profiles isn't active. Pick another one." };
  }
  // none of the day numbers may exist yet in this cohort (any spelling case)
  const days = sessions.map((s) => s.day_number);
  const { data: same } = await db().from("b2c_sessions").select("day_number").ilike("program", program).ilike("cohort", cohort).in("day_number", days);
  if (same?.length) return { error: `${program} ${cohort} already has Day ${(same as { day_number: number }[]).map((x) => x.day_number).sort((a, b) => a - b).join(", ")}. Start from a later day number.` };
  const today = todayISO();
  const { data: made, error } = await db()
    .from("b2c_sessions")
    .insert(
      sessions.map((r) => {
        const past = r.date < today;
        return {
          program: r.program, cohort: r.cohort, format: r.format, day_number: r.day_number, session: r.session,
          date: r.date, start_time: r.start_time, end_time: r.end_time, location: r.location, meeting_link: r.meeting_link,
          trainer_id: r.trainer, trainer_name: r.trainer ? names.get(r.trainer)! : null,
          status: !r.trainer ? "needs_trainer" : past ? "confirmed" : "awaiting_trainer",
          trainer_asked_at: r.trainer && past ? new Date().toISOString() : null,
          delivered: false, imported_by: me.id,
        };
      }),
    )
    .select("id");
  if (error || !made) return { error: error?.code === "23505" ? `Some of these days already exist in ${program} ${cohort}. Start from a later day number.` : "Couldn't create the cohort. Please try again." };
  const upcoming = sessions.some((r) => r.trainer && r.date >= today);
  if (upcoming) await askB2CTrainers(today).catch((e) => console.error("[askB2CTrainers]", e));
  await audit(me.id, "b2c_session_created", null, { title: `${program} ${cohort} — ${sessions.length} sessions`, sessions: made.map((m) => m.id) });
  revalidatePath("/admin/b2c");
  revalidatePath("/calendar");
  revalidatePath("/me/calendar");
  const open = sessions.filter((r) => !r.trainer).length;
  return { ok: `Created ${program} ${cohort}: ${sessions.length} sessions (Day ${days[0]}–${days[days.length - 1]}). They're on the calendar now${upcoming ? ", and their trainers were emailed to confirm" : ""}${open ? `; ${open} still need${open === 1 ? "s" : ""} a trainer` : ""}.` };
}

// Reads a filled B2C Cohort template into the Create a cohort form (nothing is saved here): the person checks the
// sessions in the form and presses Create cohort, which runs the same checks as a cohort typed by hand.
export async function readB2CCohortFile(fd: FormData): Promise<{ error?: string; errors?: string[]; cohort?: B2CCohortFile }> {
  await requireAccess("te.b2c");
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the filled B2C Cohort template (.xlsx) first." };
  if (!/\.xlsx$/i.test(file.name)) return { error: "Upload the cohort template as an Excel .xlsx file." };
  if (file.size > MAX_BYTES) return { error: "That file is over 4 MB." };
  const sheet = await readB2CCohortWorkbook(await file.arrayBuffer());
  if (!sheet) return { error: "Couldn't read that file. Save it as an Excel .xlsx and try again." };
  const { data: active } = await db().from("trainers").select("id, full_name").eq("active", true);
  const read = parseB2CCohortSheet(sheet, (active ?? []) as { id: string; full_name: string }[]);
  if ("errors" in read) return { errors: read.errors };
  return { cohort: read };
}
