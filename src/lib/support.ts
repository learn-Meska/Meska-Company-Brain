import "server-only";
import { db } from "./supabase";
import { esc, siteUrl } from "./email";
import { fmtDate, fmtTime, hoursOverlap, todayISO, trainerTitle } from "./format";
import { trainingIcs } from "./ics";
import { backupIds, type BackupCols } from "./backup-rules";
import { bookingRows, notify, stepFor, userById, type BookingRow } from "./notify";
import { helpers, SUPPORT, SUPPORT_ROLES, supportIds, type SupportCols, type SupportRole } from "./phase";

// The optional co-facilitator and shadowers of a training day.
// No auth checks here, so never export these from a "use server" file.

type Who = SupportCols & BackupCols;
export const supportOf = supportIds;
// Days someone supports, for .or(...): the id must be a checked uuid.
export const supportFilter = (trainerId: string) => `cofacilitator_id.eq.${trainerId},shadower_ids.cs.{${trainerId}}`;
// The same, with the days they are a backup on.
export const onDayFilter = (trainerId: string) => `${supportFilter(trainerId)},backup_ids.cs.{${trainerId}}`;
export const supportRole = (b: Who, trainerId: string) => SUPPORT_ROLES.find((r) => supportOf(b, r).includes(trainerId)) ?? null;

// What someone does on a day they don't deliver, for its label ("Co-facilitating", "Shadowing", "Backup").
export const helpingLabel = (b: Who, trainerId: string) => {
  const role = supportRole(b, trainerId);
  return role ? SUPPORT[role].badge : "Backup";
};

// Names of the co-facilitators, shadowers and backups on these days (trainer id -> name).
export async function supportNames(rows: Who[]) {
  const ids = [...new Set(rows.flatMap((r) => [...helpers(r), ...backupIds(r)]))];
  if (!ids.length) return new Map<string, string>();
  const { data } = await db().from("trainers").select("id, full_name").in("id", ids);
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((t) => [t.id, t.full_name]));
}

// "Co-facilitator" / "Shadowers" and the names, for each role the day has.
export function supportLines(b: Who, names: Map<string, string>): [string, string][] {
  const line = (label: string, ids: string[]): [string, string][] => (ids.length ? [[ids.length > 1 ? `${label}s` : label, ids.map((id) => names.get(id) ?? "—").join(", ")]] : []);
  return [...SUPPORT_ROLES.flatMap((role) => line(SUPPORT[role].label, supportOf(b, role))), ...line("Backup trainer", backupIds(b))];
}

// A day that already happened (or was marked delivered): its co-facilitator and shadowers can still be put on
// record, without emailing anyone.
export const supportIsPast = (b: { date: string; finished_at?: string | null }) => !!b.finished_at || b.date < todayISO();

// Why this trainer can't take the role, or null. `others` are everyone else on the day. Being on another training
// at the same time doesn't stop it: Training Excellence may add any trainer (the screens say so).
export async function supportError(_d: { id: string; date: string; slots: string[] }, role: SupportRole, id: string, others: (string | null)[]) {
  const { label, fits, who } = SUPPORT[role];
  if (others.includes(id)) return "One person can't have two roles on the same day.";
  const { data } = await db().from("trainers").select("full_name, active, phase").eq("id", id).maybeSingle();
  const t = data as { full_name: string; active: boolean; phase: string } | null;
  if (!t) return `Choose the ${label.toLowerCase()} again.`;
  if (!fits(t)) return `${t.full_name} can't be the ${label.toLowerCase()}. ${who}`;
  return null;
}

export async function isBooked(trainerId: string, d: { id: string; date: string; start_time: string; end_time: string }) {
  const { data } = await db().from("booking_locks").select("booking_id, bookings(start_time, end_time)").eq("trainer_id", trainerId).eq("date", d.date);
  return ((data ?? []) as unknown as { booking_id: string; bookings: { start_time: string; end_time: string } | null }[]).some((l) => l.booking_id !== d.id && hoursOverlap(d.start_time, d.end_time, l.bookings));
}

// How many sessions a trainer has shadowed, and how many are coming up.
export async function shadowCounts(trainerId: string) {
  const { data } = await db().from("bookings").select("date, status").contains("shadower_ids", [trainerId]).in("status", ["awaiting_trainer", "confirmed"]);
  const rows = (data ?? []) as { date: string; status: string }[];
  const today = todayISO();
  return { done: rows.filter((r) => r.status === "confirmed" && r.date < today).length, upcoming: rows.filter((r) => r.date >= today).length };
}

export async function recipient(id: string) {
  const { data } = await db().from("trainers").select("full_name, email, user_id").eq("id", id).maybeSingle();
  const t = data as { full_name: string; email: string | null; user_id: string | null } | null;
  if (!t) return null;
  if (t.user_id) return userById(t.user_id);
  return t.email ? { id: "", email: t.email, full_name: t.full_name } : null;
}

// What they are told. They only get the day's date, time, place and trainer: never the client, value or content.
export type SupportNews = "assigned" | "changed" | "removed" | "cancelled";
export async function tellSupport(b: BookingRow, role: SupportRole, id: string, news: SupportNews) {
  const name = trainerTitle(b);
  const day = fmtDate(b.date, { weekday: "long", day: "numeric", month: "long" });
  const off = news === "removed" || news === "cancelled";
  const { doing, verb, role: job } = SUPPORT[role];
  const text = {
    assigned: { title: `You're ${doing}: ${name}`, subject: `You're ${doing} ${name} on ${day}`, heading: `You'll ${verb} a training`, intro: `You were chosen to <b>${verb}</b> the training below: ${job}` },
    changed: { title: `Updated, you're ${doing}: ${name}`, subject: `Changed: ${name}, which you're ${doing}, on ${day}`, heading: `The training you're ${doing} changed`, intro: `The details of a training you're ${doing} changed. These are the new ones.` },
    removed: { title: `You're no longer ${doing}: ${name}`, subject: `You're no longer ${doing} ${name} on ${day}`, heading: `You're no longer ${doing} this training`, intro: "The slot is free again in your calendar." },
    cancelled: { title: `Cancelled: ${name}, which you were ${doing}`, subject: `Cancelled: ${name} on ${day}, which you were ${doing}`, heading: `A training you were ${doing} was cancelled`, intro: "The slot is free again in your calendar." },
  }[news];
  await notify([await recipient(id)], {
    title: text.title,
    body: `${day}, ${fmtTime(b.start_time)} – ${fmtTime(b.end_time)}`,
    link: "/me/calendar",
    email: {
      subject: text.subject,
      heading: text.heading,
      step: off ? undefined : stepFor(b),
      intro: text.intro,
      rows: [...bookingRows(b, true).filter(([k]) => k !== "Status"), ...(off ? [] : ([["Trainer", esc(b.trainers?.full_name ?? "To be assigned")]] as [string, string][]))],
      next: off ? ["Nothing is needed from you. Open the attached file to remove the event from your calendar."] : ["You don't need to confirm. Open the attached invite to add it to your calendar, and tell Training Excellence if you can't make it."],
      button: "Open my calendar",
      attachments: [
        {
          filename: off ? "meska-training-cancelled.ics" : "meska-training.ics",
          content: trainingIcs({ ...b, content: "" }, `${siteUrl()}/me/calendar`, off, `${SUPPORT[role].badge}: `),
          contentType: `text/calendar; charset=utf-8; method=${off ? "CANCEL" : "PUBLISH"}`,
        },
      ],
    },
  });
}
