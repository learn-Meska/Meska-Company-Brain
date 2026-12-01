import "server-only";
import { db } from "./supabase";
import { esc, siteUrl } from "./email";
import { fmtDate, fmtTime, todayISO, trainerTitle } from "./format";
import { trainingIcs } from "./ics";
import { bookingRows, notify, stepFor, userById, type BookingRow } from "./notify";
import { canShadow } from "./phase";

// No auth checks here, so never export these from a "use server" file.

// Names of the shadowers on these days (trainer id -> name).
export async function shadowerNames(rows: { shadower_id?: string | null }[]) {
  const ids = [...new Set(rows.map((r) => r.shadower_id).filter((x): x is string => !!x))];
  if (!ids.length) return new Map<string, string>();
  const { data } = await db().from("trainers").select("id, full_name").in("id", ids);
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((t) => [t.id, t.full_name]));
}

// Why this trainer can't shadow the day, or null. Being booked is checked here for a clear message; the database
// refuses it as well.
export async function shadowerError(d: { id: string; date: string; slots: string[] }, shadowerId: string, trainerId: string | null) {
  if (shadowerId === trainerId) return "The trainer of a day can't also shadow it.";
  const { data } = await db().from("trainers").select("full_name, active, phase, also_shadowing").eq("id", shadowerId).maybeSingle();
  const t = data as { full_name: string; active: boolean; phase: string; also_shadowing: boolean } | null;
  if (!t) return "Choose the shadower again.";
  if (!canShadow(t)) return `${t.full_name} isn't in the Shadowing phase, so they can't be assigned as a shadower.`;
  if (await isBooked(shadowerId, d)) return `${t.full_name} is already booked at that time, so they can't shadow this day.`;
  return null;
}

export async function isBooked(trainerId: string, d: { id: string; date: string; slots: string[] }) {
  const { data } = await db().from("booking_locks").select("slot, booking_id").eq("trainer_id", trainerId).eq("date", d.date);
  return ((data ?? []) as { slot: string; booking_id: string }[]).some((l) => l.booking_id !== d.id && d.slots.includes(l.slot));
}

// How many sessions a trainer has shadowed, and how many are coming up.
export async function shadowCounts(trainerId: string) {
  const { data } = await db().from("bookings").select("date, status").eq("shadower_id", trainerId).in("status", ["awaiting_trainer", "confirmed"]);
  const rows = (data ?? []) as { date: string; status: string }[];
  const today = todayISO();
  return { done: rows.filter((r) => r.status === "confirmed" && r.date < today).length, upcoming: rows.filter((r) => r.date >= today).length };
}

async function shadowerRecipient(id: string) {
  const { data } = await db().from("trainers").select("full_name, email, user_id").eq("id", id).maybeSingle();
  const t = data as { full_name: string; email: string | null; user_id: string | null } | null;
  if (!t) return null;
  if (t.user_id) return userById(t.user_id);
  return t.email ? { id: "", email: t.email, full_name: t.full_name } : null;
}

// What the shadower is told. They only get the day's date, time, place and trainer: never the client, value or content.
export type ShadowNews = "assigned" | "changed" | "removed" | "cancelled";
export async function tellShadower(b: BookingRow, shadowerId: string, news: ShadowNews) {
  const name = trainerTitle(b);
  const day = fmtDate(b.date, { weekday: "long", day: "numeric", month: "long" });
  const off = news === "removed" || news === "cancelled";
  const text = {
    assigned: { title: `You're shadowing: ${name}`, subject: `You're shadowing ${name} on ${day}`, heading: "You'll shadow a training", intro: "You were chosen to <b>shadow</b> the training below: you attend with the trainer and don't deliver it." },
    changed: { title: `Shadowing updated: ${name}`, subject: `Changed: the training you shadow, ${name}, on ${day}`, heading: "The training you shadow changed", intro: "The details of a training you shadow changed. These are the new ones." },
    removed: { title: `You're no longer shadowing: ${name}`, subject: `You're no longer shadowing ${name} on ${day}`, heading: "You're no longer shadowing this training", intro: "The slot is free again in your calendar." },
    cancelled: { title: `Cancelled: ${name}, which you were shadowing`, subject: `Cancelled: ${name} on ${day}, which you were shadowing`, heading: "A training you were shadowing was cancelled", intro: "The slot is free again in your calendar." },
  }[news];
  await notify([await shadowerRecipient(shadowerId)], {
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
          filename: off ? "meska-shadowing-cancelled.ics" : "meska-shadowing.ics",
          content: trainingIcs({ ...b, content: "" }, `${siteUrl()}/me/calendar`, off, "Shadowing: "),
          contentType: `text/calendar; charset=utf-8; method=${off ? "CANCEL" : "PUBLISH"}`,
        },
      ],
    },
  });
}
