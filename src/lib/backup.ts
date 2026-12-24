import "server-only";
import { trainerStatusesFor } from "./availability";
import { backupIds, takesBackups, upcomingForBackups, type BackupCols } from "./backup-rules";
import { b2bWhere } from "./all-trainings";
import { esc } from "./email";
import { fmtDate, fmtTime, todayISO } from "./format";
import { BOOKING_SELECT, notify, type BookingRow } from "./notify";
import type { DayStanding } from "./standing";
import { db } from "./supabase";
import { recipient } from "./support";

// Backup trainers of B2B days and B2C sessions. No auth checks here, so never export these from a "use server" file.

// What a backup is told about a day: never the client, value or content.
export type BackupNewsDay = { title: string; when: string; where: string; trainer: string };
// A B2B day for its backups: like the All trainings calendar, neither the program name nor the written location, which
// often name the client.
export const b2bBackupNews = (b: BookingRow): BackupNewsDay => ({
  title: `B2B training, Day ${b.day_number}`,
  when: `${fmtDate(b.date, { weekday: "short", day: "numeric", month: "short" })}, ${fmtTime(b.start_time)} – ${fmtTime(b.end_time)}`,
  where: b2bWhere(b),
  trainer: b.trainers?.full_name ?? "To be assigned",
});
export type BackupNews = "assigned" | "changed" | "removed" | "cancelled";

// One email per person, however many days.
export async function tellBackup(trainerId: string, news: BackupNews, days: BackupNewsDay[]) {
  if (!days.length) return;
  const first = days[0];
  const n = days.length;
  const what = n > 1 ? `${first.title} and ${n - 1} more ${n > 2 ? "days" : "day"}` : first.title;
  const text = {
    assigned: { title: `You're a backup trainer: ${what}`, heading: "You're a backup trainer", intro: `You were chosen as a <b>backup trainer</b> for the training${n > 1 ? " days" : ""} below. If the trainer can't make it, Training Excellence will contact you.` },
    changed: { title: `Updated, you're a backup trainer: ${what}`, heading: "A training you're a backup for changed", intro: "The details of a training you're a backup trainer for changed. These are the new ones." },
    removed: { title: `You're no longer a backup trainer: ${what}`, heading: "You're no longer a backup trainer", intro: `You're no longer a backup trainer for the training${n > 1 ? " days" : ""} below.` },
    cancelled: { title: `Cancelled, you were a backup trainer: ${what}`, heading: "A training you were a backup for was cancelled", intro: "The training below was cancelled, so no backup is needed." },
  }[news];
  const off = news === "removed" || news === "cancelled";
  await notify([await recipient(trainerId)], {
    title: text.title,
    body: n > 1 ? `${n} days, first ${first.when}` : first.when,
    link: "/me/calendar",
    email: {
      subject: n > 1 ? text.title : `${text.title} on ${first.when}`,
      heading: text.heading,
      intro: text.intro,
      rows: days.map((d) => [esc(d.when), [d.title, d.where, ...(off ? [] : [`Trainer: ${d.trainer}`])].map(esc).join(" · ")] as [string, string]),
      next: [off ? "Nothing is needed from you." : "You don't need to confirm, and your time isn't blocked. Tell Training Excellence if you can't be a backup."],
      button: "Open my calendar",
    },
  });
}

export type BackupCardDay = { id: string; label: string; trainerId: string | null; current: string[]; standing: DayStanding };

// What the Backup trainers card needs: every active trainer, and where each one stands on each day.
export async function backupCard(days: (BackupCols & { id: string; label: string; date: string; start_time: string; end_time: string; trainer_id: string | null })[]) {
  const r = await trainerStatusesFor(days.map((d) => ({ id: d.id, date: d.date, start: d.start_time.slice(0, 5), end: d.end_time.slice(0, 5) })));
  return {
    trainers: r.trainers.map((t) => ({ id: t.id, full_name: t.full_name })),
    days: days.map((d, i): BackupCardDay => ({ id: d.id, label: d.label, trainerId: d.trainer_id, current: backupIds(d), standing: { status: r.days[i].status, said: r.days[i].said, on: r.days[i].on } })),
  };
}

// The card's data for a B2B day: this day, and the training's other days still to come. Null when it can't take backups.
export async function bookingBackups(b: BookingRow, allowed: boolean, all?: BookingRow[]) {
  const asDay = (d: BookingRow) => ({ ...d, done: !!d.finished_at });
  if (!allowed || !takesBackups(asDay(b))) return null;
  let days = all ?? [b];
  if (!all && (b.deal_id || b.batch_id)) {
    const q = db().from("bookings").select(BOOKING_SELECT);
    const { data } = await (b.deal_id ? q.eq("deal_id", b.deal_id) : q.eq("batch_id", b.batch_id!)).order("day_number");
    days = (data ?? []) as BookingRow[];
  }
  const today = todayISO();
  const upcoming = days.filter((d) => upcomingForBackups(asDay(d), today)).map((d) => d.id);
  const shown = days.filter((d) => d.id === b.id || upcoming.includes(d.id));
  const card = await backupCard(shown.map((d) => ({ ...d, label: `Day ${d.day_number} · ${fmtDate(d.date, { weekday: "short", day: "numeric", month: "short" })}` })));
  return { ...card, upcoming };
}
