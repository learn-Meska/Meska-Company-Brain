"use server";

import { after } from "next/server";
import { sendShootingAlerts } from "@/lib/shooting-alerts";
import { revalidatePath } from "next/cache";
import { requireAccess, requireRole } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { audit } from "@/lib/notify";
import { B2C_STATUS, parseB2CCohortSheet, parseB2CSessionsSheet, readB2CCohort, type B2CCohortFile, type B2CCohortRow, type B2CNewSession, type B2CStatus } from "@/lib/b2c";
import { isUuid } from "@/lib/format";
import { askB2CTrainers } from "@/lib/b2c-confirm";
import { todayISO } from "@/lib/format";
import { readB2CCohortWorkbook } from "@/lib/b2c-xlsx";

const MAX_BYTES = 4 * 1024 * 1024;

export type B2CCheckResult = {
  error?: string;
  ok?: string;
  // the template matched and every row is valid
  valid?: boolean;
  errors?: string[];
  total?: number;
  cohorts?: { program: string; cohort: string; sessions: number; first: string; last: string; days: string }[];
  byStatus?: Record<string, number>;
  preview?: { key: string; date: string; start_time: string; end_time: string; program: string; cohort: string; session: string; trainer: string; format: string }[];
};

type NewSession = B2CNewSession & { trainer: string | null };
type Planned = { program: string; cohort: string; sessions: NewSession[] };

const statusFor = (r: { trainer: string | null; date: string }, today: string): B2CStatus => (!r.trainer ? "needs_trainer" : r.date < today ? "confirmed" : "awaiting_trainer");

async function activeTrainers() {
  const { data } = await db().from("trainers").select("id, full_name").eq("active", true);
  return (data ?? []) as { id: string; full_name: string }[];
}

// Reads the uploaded B2C template and plans every cohort in it like the Create a cohort form: day numbers follow
// the cohort's last day (a new cohort starts at 1), and a session already on the calendar (same cohort, date and
// start) is refused, so uploading the same file twice adds nothing. Nothing is saved here.
async function planUpload(fd: FormData): Promise<{ error: string } | { planned: Planned[]; errors: string[] }> {
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the filled B2C template (.xlsx) first." };
  if (!/\.xlsx$/i.test(file.name)) return { error: "Upload the template as an Excel .xlsx file." };
  if (file.size > MAX_BYTES) return { error: "That file is over 4 MB. Split it into smaller files." };
  const sheet = await readB2CCohortWorkbook(await file.arrayBuffer());
  if (!sheet) return { error: "Couldn't open that file. Save it as an Excel workbook (.xlsx) and try again." };
  const read = parseB2CSessionsSheet(sheet, await activeTrainers());
  if ("errors" in read) return { planned: [], errors: read.errors };
  const planned: Planned[] = [];
  const errors: string[] = [];
  for (const c of read.cohorts) {
    const { data: have } = await db().from("b2c_sessions").select("program, cohort, day_number, date, start_time").ilike("program", c.program).ilike("cohort", c.cohort);
    const old = (have ?? []) as { program: string; cohort: string; day_number: number; date: string; start_time: string }[];
    // adding to a cohort already on the calendar keeps its spelling
    if (old.length) Object.assign(c, { program: old[0].program, cohort: old[0].cohort });
    const last = old.reduce((m, x) => Math.max(m, x.day_number), 0);
    const taken = new Set(old.map((x) => `${x.date}|${x.start_time.slice(0, 5)}`));
    const dup = c.sessions.filter((x) => taken.has(`${x.date}|${x.start_time}`));
    if (dup.length) {
      errors.push(...dup.map((x) => `Row ${x.row}: ${c.program} ${c.cohort} already has a session on ${x.date} at ${x.start_time} on the calendar.`));
      continue;
    }
    const r = readB2CCohort({ program: c.program, cohort: c.cohort, first_day: String(last + 1) }, c.sessions);
    if ("error" in r) {
      // "Session 3: …" counts the cohort's rows in the file; name the Excel row instead
      errors.push(r.error.replace(/^Session (\d+):/, (_, i) => `Row ${c.sessions[Number(i) - 1]?.row}:`).replace(/^(?!Row)/, `${c.program} ${c.cohort}: `));
      continue;
    }
    planned.push({ program: c.program, cohort: c.cohort, sessions: r.sessions });
  }
  return { planned, errors };
}

// Saves planned sessions; a trainer of an upcoming session is emailed to confirm, a past one is on record as confirmed.
async function saveSessions(meId: string, list: NewSession[], names: Map<string, string>) {
  const today = todayISO();
  const { data, error } = await db()
    .from("b2c_sessions")
    .insert(
      list.map((r) => ({
        program: r.program, cohort: r.cohort, format: r.format, day_number: r.day_number, session: r.session,
        date: r.date, start_time: r.start_time, end_time: r.end_time, location: r.location, meeting_link: r.meeting_link,
        trainer_id: r.trainer, trainer_name: r.trainer ? names.get(r.trainer) ?? null : null,
        status: statusFor(r, today),
        trainer_asked_at: r.trainer && r.date < today ? new Date().toISOString() : null,
        delivered: false, imported_by: meId,
      })),
    )
    .select("id");
  const asked = !error && list.some((r) => r.trainer && r.date >= today);
  if (asked) await askB2CTrainers(today).catch((e) => console.error("[askB2CTrainers]", e));
  return { ids: (data ?? []).map((m) => m.id as string), error, asked };
}

// Step 1: checks the file matches the template and every row is valid, and shows what the upload will add.
export async function checkB2CFile(fd: FormData): Promise<B2CCheckResult> {
  await requireAccess("te.b2c");
  const read = await planUpload(fd);
  if ("error" in read) return { error: read.error };
  const today = todayISO();
  const all = read.planned.flatMap((c) => c.sessions);
  const names = new Map((await activeTrainers()).map((t) => [t.id, t.full_name]));
  const byStatus: Record<string, number> = {};
  for (const r of all) byStatus[B2C_STATUS[statusFor(r, today)]] = (byStatus[B2C_STATUS[statusFor(r, today)]] ?? 0) + 1;
  return {
    valid: read.errors.length === 0 && all.length > 0,
    errors: read.errors,
    total: all.length,
    cohorts: read.planned.map((c) => {
      const d = c.sessions.map((x) => x.date).sort();
      return { program: c.program, cohort: c.cohort, sessions: c.sessions.length, first: d[0], last: d[d.length - 1], days: `Day ${c.sessions[0].day_number}–${c.sessions[c.sessions.length - 1].day_number}` };
    }),
    byStatus,
    preview: [...all]
      .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time))
      .slice(0, 8)
      .map((r) => ({ key: `${r.program}|${r.cohort}|${r.day_number}`, date: r.date, start_time: r.start_time, end_time: r.end_time, program: r.program, cohort: r.cohort, session: r.session, trainer: r.trainer ? names.get(r.trainer) ?? "" : "", format: r.format })),
  };
}

// Step 2: creates every cohort of a valid file, like the Create a cohort form.
export async function importB2CFile(fd: FormData): Promise<B2CCheckResult> {
  const me = await requireAccess("te.b2c");
  const read = await planUpload(fd);
  if ("error" in read) return { error: read.error };
  if (read.errors.length) return { error: `The file has ${read.errors.length} problem${read.errors.length > 1 ? "s" : ""}. Check it again and fix them before uploading.` };
  const all = read.planned.flatMap((c) => c.sessions);
  const names = new Map((await activeTrainers()).map((t) => [t.id, t.full_name]));
  const saved = await saveSessions(me.id, all, names);
  if (saved.error) {
    console.error("[importB2CFile]", saved.error.message);
    return { error: saved.error.code === "23505" ? "Some of these days were added meanwhile. Check the file again." : "Couldn't save the sessions. Please try again." };
  }
  await audit(me.id, "b2c_imported", null, { sessions: all.length, cohorts: read.planned.map((c) => `${c.program} ${c.cohort}`) });
  revalidatePath("/admin/b2c");
  revalidatePath("/calendar");
  revalidatePath("/me/calendar");
  const n = read.planned.length;
  return { ok: `Uploaded ${all.length} B2C session${all.length === 1 ? "" : "s"} in ${n} cohort${n === 1 ? "" : "s"}. They're on the calendar now${saved.asked ? ", and their trainers were emailed to confirm" : ""}.`, total: all.length };
}

// Removes every uploaded session of one cohort, e.g. after uploading the wrong file.
export async function removeB2CCohort(fd: FormData): Promise<{ error?: string; ok?: string }> {
  after(sendShootingAlerts); // a day with a shooting booked warns the shooting crew at once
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

// Creates a cohort straight from the form on /admin/b2c. Program + Cohort + Day # must be new.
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
  const saved = await saveSessions(me.id, sessions, names);
  const { ids: made, error } = saved;
  if (error) return { error: error.code === "23505" ? `Some of these days already exist in ${program} ${cohort}. Start from a later day number.` : "Couldn't create the cohort. Please try again." };
  const upcoming = saved.asked;
  await audit(me.id, "b2c_session_created", null, { title: `${program} ${cohort} — ${sessions.length} sessions`, sessions: made });
  revalidatePath("/admin/b2c");
  revalidatePath("/calendar");
  revalidatePath("/me/calendar");
  const open = sessions.filter((r) => !r.trainer).length;
  return { ok: `Created ${program} ${cohort}: ${sessions.length} sessions (Day ${days[0]}–${days[days.length - 1]}). They're on the calendar now${upcoming ? ", and their trainers were emailed to confirm" : ""}${open ? `; ${open} still need${open === 1 ? "s" : ""} a trainer` : ""}.` };
}

// Reads a filled B2C template into the Create a cohort form (nothing is saved here): the person checks the
// sessions in the form and presses Create cohort, which runs the same checks as a cohort typed by hand.
export async function readB2CCohortFile(fd: FormData): Promise<{ error?: string; errors?: string[]; cohort?: B2CCohortFile }> {
  await requireAccess("te.b2c");
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose the filled B2C template (.xlsx) first." };
  if (!/\.xlsx$/i.test(file.name)) return { error: "Upload the template as an Excel .xlsx file." };
  if (file.size > MAX_BYTES) return { error: "That file is over 4 MB." };
  const sheet = await readB2CCohortWorkbook(await file.arrayBuffer());
  if (!sheet) return { error: "Couldn't read that file. Save it as an Excel .xlsx and try again." };
  const { data: active } = await db().from("trainers").select("id, full_name").eq("active", true);
  const read = parseB2CCohortSheet(sheet, (active ?? []) as { id: string; full_name: string }[]);
  if ("errors" in read) return { errors: read.errors };
  return { cohort: read };
}
