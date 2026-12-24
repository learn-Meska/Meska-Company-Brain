"use server";

import { revalidatePath } from "next/cache";
import { requireAccess } from "@/lib/auth";
import { b2cTitle, b2cWhen, b2cWhere } from "@/lib/b2c-confirm";
import { b2bBackupNews, tellBackup, type BackupNewsDay } from "@/lib/backup";
import { backupChanges, takesBackups, upcomingForBackups, type BackupDay } from "@/lib/backup-rules";
import { isUuid, todayISO } from "@/lib/format";
import { audit, BOOKING_SELECT, type BookingRow } from "@/lib/notify";
import { db } from "@/lib/supabase";

type Day = BackupDay & { name: string; news: BackupNewsDay };
type Session = {
  id: string; program: string; cohort: string; session: string; format: string; location: string | null; meeting_link: string | null; delivered: boolean | null; date: string; start_time: string; end_time: string;
  status: string; trainer_id: string | null; trainer_name: string | null; backup_ids: string[] | null;
};
const SESSION = "id, program, cohort, session, format, location, meeting_link, delivered, date, start_time, end_time, status, trainer_id, trainer_name, backup_ids";

const b2bDay = (b: BookingRow): Day => ({
  id: b.id, date: b.date, trainer_id: b.trainer_id, status: b.status, done: !!b.finished_at, backup_ids: b.backup_ids,
  name: `${b.program_name} — Day ${b.day_number}`,
  news: b2bBackupNews(b),
});
const b2cDay = (s: Session): Day => ({
  id: s.id, date: s.date, trainer_id: s.trainer_id, status: s.status, done: !!s.delivered, backup_ids: s.backup_ids,
  name: b2cTitle(s),
  news: { title: b2cTitle(s), when: b2cWhen(s), where: b2cWhere(s), trainer: s.trainer_name ?? "To be assigned" },
});

// The day asked for, and with `all` every day of its training (B2B) or session of its cohort (B2C).
async function load(kind: "b2b" | "b2c", id: string, all: boolean): Promise<Day[]> {
  if (kind === "b2b") {
    const { data } = await db().from("bookings").select(BOOKING_SELECT).eq("id", id).maybeSingle();
    const b = data as BookingRow | null;
    if (!b) return [];
    if (!all || (!b.deal_id && !b.batch_id)) return [b2bDay(b)];
    const q = db().from("bookings").select(BOOKING_SELECT);
    const { data: rows } = await (b.deal_id ? q.eq("deal_id", b.deal_id) : q.eq("batch_id", b.batch_id!)).order("day_number");
    return ((rows ?? []) as BookingRow[]).map(b2bDay);
  }
  const { data } = await db().from("b2c_sessions").select(SESSION).eq("id", id).maybeSingle();
  const s = data as Session | null;
  if (!s) return [];
  if (!all) return [b2cDay(s)];
  const { data: rows } = await db().from("b2c_sessions").select(SESSION).eq("program", s.program).eq("cohort", s.cohort).order("date");
  return ((rows ?? []) as Session[]).map(b2cDay);
}

// Training Excellence sets Backup 1 and Backup 2, for one day or for every upcoming day of the training. The people
// added and removed get one email each. A day that already happened is only put on record.
export async function setBackups(fd: FormData): Promise<{ error: string } | { ok: string }> {
  const me = await requireAccess("te.assign");
  const id = String(fd.get("id") ?? "");
  const kind = fd.get("kind");
  const all = fd.get("scope") === "all";
  const wanted = [fd.get("backup1"), fd.get("backup2")].map((x) => String(x ?? "") || null);
  if (!isUuid(id) || (kind !== "b2b" && kind !== "b2c") || wanted.some((x) => x && !isUuid(x))) return { error: "Choose the backup trainers again." };
  if (wanted[0] && wanted[0] === wanted[1]) return { error: "Backup 1 and Backup 2 must be two different trainers." };
  const today = todayISO();
  const days = (await load(kind, id, all)).filter((d) => (all ? upcomingForBackups(d, today) : takesBackups(d)));
  if (!days.length) return { error: all ? "No upcoming day can take a backup trainer." : "This day can't take a backup trainer." };
  const { changes, skipped } = backupChanges(days, wanted);
  if (skipped.length && !all) return { error: "The trainer of this day can't also be their own backup." };
  const ids = [...new Set([...wanted, ...changes.flatMap((c) => c.was), ...skipped.map((s) => s.trainer)].filter((x): x is string => !!x))];
  const { data: people } = ids.length ? await db().from("trainers").select("id, full_name, active").in("id", ids) : { data: [] };
  const person = new Map(((people ?? []) as { id: string; full_name: string; active: boolean }[]).map((p) => [p.id, p]));
  if (changes.some((c) => c.added.some((a) => !person.get(a)?.active))) return { error: "That trainer's profile isn't active. Pick another one." };
  const names = (xs: string[]) => xs.map((x) => person.get(x)?.full_name ?? "—").join(", ");

  const byId = new Map(days.map((d) => [d.id, d]));
  const added = new Map<string, BackupNewsDay[]>();
  const removed = new Map<string, BackupNewsDay[]>();
  let saved = 0;
  let failed = 0;
  for (const c of changes) {
    const d = byId.get(c.id)!;
    const { data, error } = await db().from(kind === "b2b" ? "bookings" : "b2c_sessions").update({ backup_ids: c.now }).eq("id", c.id).eq("status", d.status).select("id");
    if (error || !data?.length) {
      failed++;
      continue;
    }
    saved++;
    const details = { backups: names(c.now) || "None", ...(c.was.length ? { previous: names(c.was) } : {}) };
    if (kind === "b2b") await audit(me.id, "backup_set", c.id, { program: d.name, ...details });
    else await audit(me.id, "b2c_backup_set", null, { session: c.id, title: d.name, ...details });
    if (d.date < today || d.done) continue;
    for (const a of c.added) added.set(a, [...(added.get(a) ?? []), d.news]);
    for (const r of c.removed) removed.set(r, [...(removed.get(r) ?? []), d.news]);
  }
  for (const [who, list] of added) await tellBackup(who, "assigned", list);
  for (const [who, list] of removed) await tellBackup(who, "removed", list);

  for (const p of ["/calendar", "/me/calendar", "/me/bookings"]) revalidatePath(p);
  for (const p of ["/bookings", "/dashboard", "/b2c"]) revalidatePath(p, "layout");
  if (failed) return { error: `${saved ? `Saved ${saved} of ${changes.length} days. ` : ""}Something changed in the meantime. Refresh the page and try again.` };
  const own = skipped.length ? ` ${names([...new Set(skipped.map((s) => s.trainer))])} is the trainer on ${skipped.length === 1 ? "one day" : `${skipped.length} days`}, so isn't a backup there.` : "";
  if (!saved) return { ok: `Nothing changed.${own}` };
  const chosen = wanted.filter((x): x is string => !!x);
  const told = added.size || removed.size ? " Everyone added or removed was emailed." : " Nobody was emailed.";
  return { ok: `${chosen.length ? `Backup: ${names(chosen)}` : "Backups removed"}${days.length > 1 ? ` (${saved} ${kind === "b2b" ? "day" : "session"}${saved === 1 ? "" : "s"} updated)` : ""}.${told}${own}` };
}
