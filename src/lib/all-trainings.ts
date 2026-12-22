// "All trainings" on a trainer's calendar: every B2B day and B2C session of the month, to look at only.
// Pure rules, tested in tests/all-trainings.test.ts. The page hands the browser nothing but these cards, so a client's
// name, a Zoom link or a status can never reach a trainer from here. A B2B card says only "B2B training": the program
// name and the written location often name the client, so neither is used.
import { helpers, type SupportCols } from "./phase";

export type GlanceCard = { id: string; kind: "B2B" | "B2C"; date: string; start_time: string; end_time: string; title: string; trainer: string; where: string; mine: boolean };

type Common = SupportCols & { id: string; date: string; start_time: string; end_time: string; location: string | null; meeting_link: string | null; trainer_id: string | null };
// program_name is read only to leave QA trainings out
export type GlanceBooking = Common & { program_name: string; trainers: { full_name: string } | null };
export type GlanceSession = Common & { program: string; cohort: string; session: string; format: string; trainer_name: string | null };

const COMMON = "id, date, start_time, end_time, location, meeting_link, trainer_id, cofacilitator_id, shadower_ids";
export const GLANCE_BOOKING_SELECT = `${COMMON}, program_name, trainers(full_name)`;
export const GLANCE_SESSION_SELECT = `${COMMON}, program, cohort, session, format, trainer_name`;
// Cancelled and declined days are left out.
export const GLANCE_BOOKING_STATUSES = ["needs_trainer", "pending_approval", "awaiting_trainer", "confirmed"];

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const MAPS_RE = /google\.[a-z.]+\/maps|maps\.google|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.apple/i;

// The place of a B2C session in words. A link is never shown: a map becomes "Client site", any other link (Zoom, Teams…) "Online".
export function glanceWhere(x: { location: string | null; meeting_link?: string | null; format?: string }): string {
  const raw = (x.location ?? "").trim();
  const words = raw.replace(URL_RE, " ").replace(/\s+/g, " ").replace(/^[\s:,\-–|]+|[\s:,\-–|]+$/g, "");
  if (words) return words;
  if (MAPS_RE.test(raw)) return "Client site";
  if (raw || x.format === "online" || x.meeting_link) return "Online";
  return "To be confirmed";
}

// The place of a B2B day, without naming the client: "Online", "Client site" or "To be confirmed".
export function b2bWhere(x: { location: string | null; meeting_link?: string | null }): string {
  const where = glanceWhere(x);
  if (/^(not confirmed|to be confirmed|tbc|tbd)\b/i.test(where)) return "To be confirmed";
  return /^(online|virtual|zoom|via zoom)\b/i.test(where) ? "Online" : "Client site";
}

// "Sayed (no profile)" is how an unmatched name is stored; trainers see "Sayed".
const trainerName = (name: string | null | undefined) => (name ?? "").replace(/\s*\(no profile\)/gi, "").trim() || "To be confirmed";

const isQa = (name: string) => /^qa\b/i.test(name.trim());

export function glanceCards(bookings: GlanceBooking[], sessions: GlanceSession[], trainerId: string): GlanceCard[] {
  const card = (x: Common, kind: GlanceCard["kind"], title: string, trainer: string | null | undefined, where: string): GlanceCard => ({
    id: x.id, kind, date: x.date, start_time: x.start_time, end_time: x.end_time, title, trainer: trainerName(trainer), where,
    mine: x.trainer_id === trainerId || helpers(x).includes(trainerId),
  });
  return [
    ...bookings.filter((b) => !isQa(b.program_name)).map((b) => card(b, "B2B", "B2B training", b.trainers?.full_name, b2bWhere(b))),
    ...sessions.filter((s) => !isQa(s.program)).map((s) => card(s, "B2C", `${s.program} ${s.cohort} - ${s.session}`, s.trainer_name, glanceWhere(s))),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time) || a.title.localeCompare(b.title));
}
