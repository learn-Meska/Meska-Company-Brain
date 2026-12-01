import "server-only";
import { db } from "./supabase";
import { esc, siteUrl } from "./email";
import { fmtDate, fmtTime, todayISO, trainerTitle } from "./format";
import { trainingIcs } from "./ics";
import { bookingRows, notify, stepFor, userById, type BookingRow } from "./notify";
import { SUPPORT, SUPPORT_ROLES, type SupportRole } from "./phase";

// The optional co-facilitator and shadower of a training day.
// No auth checks here, so never export these from a "use server" file.

type Who = { shadower_id?: string | null; cofacilitator_id?: string | null };
export const supportOf = (b: Who, role: SupportRole) => b[SUPPORT[role].col] ?? null;
// Days someone supports, for .or(...): the id must be a checked uuid.
export const supportFilter = (trainerId: string) => SUPPORT_ROLES.map((r) => `${SUPPORT[r].col}.eq.${trainerId}`).join(",");
export const supportRole = (b: Who, trainerId: string) => SUPPORT_ROLES.find((r) => supportOf(b, r) === trainerId) ?? null;

// Names of the co-facilitators and shadowers on these days (trainer id -> name).
export async function supportNames(rows: Who[]) {
  const ids = [...new Set(rows.flatMap((r) => SUPPORT_ROLES.map((role) => supportOf(r, role))).filter((x): x is string => !!x))];
  if (!ids.length) return new Map<string, string>();
  const { data } = await db().from("trainers").select("id, full_name").in("id", ids);
  return new Map(((data ?? []) as { id: string; full_name: string }[]).map((t) => [t.id, t.full_name]));
}

// "Co-facilitator" / "Shadower" and the name, for each role the day has.
export function supportLines(b: Who, names: Map<string, string>): [string, string][] {
  return SUPPORT_ROLES.flatMap((role) => {
    const id = supportOf(b, role);
    return id ? [[SUPPORT[role].label, names.get(id) ?? "—"] as [string, string]] : [];
  });
}

// Why this trainer can't take the role, or null. `others` are the day's trainer and the other role. Being booked is
// checked here for a clear message; the database refuses it as well.
export async function supportError(d: { id: string; date: string; slots: string[] }, role: SupportRole, id: string, others: (string | null)[]) {
  const { label, fits, who } = SUPPORT[role];
  if (others.includes(id)) return "One person can't have two roles on the same day.";
  const { data } = await db().from("trainers").select("full_name, active, phase, also_shadowing").eq("id", id).maybeSingle();
  const t = data as { full_name: string; active: boolean; phase: string; also_shadowing: boolean } | null;
  if (!t) return `Choose the ${label.toLowerCase()} again.`;
  if (!fits(t)) return `${t.full_name} can't be the ${label.toLowerCase()}. ${who}`;
  if (await isBooked(id, d)) return `${t.full_name} is already booked at that time.`;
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

async function recipient(id: string) {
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
