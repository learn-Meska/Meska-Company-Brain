// Shooting days: a video shooting booked on one B2B training day or B2C session. Pure rules, tested in
// tests/shooting.test.ts. The database queues an alert (shooting_alerts) whenever a day with a shooting changes its
// date, time, location or format, is cancelled or is removed; src/lib/shooting-alerts.ts emails it.
import { hasAccess } from "./team-access";
import { fmtDate, fmtTime } from "./format";

type Actor = { id: string; role: string; real_role: string; team_admin_of?: string[] | null; team_leader_of?: string[] | null; permissions?: string[] | null };

// Company admins in the Admin view and the logins "Book shooting" was ticked for. Previewing another view
// shows only what that view can do: an admin previewing Growth can book, Operations Coordinator, Training Excellence, Content or Trainer can't.
export const booksShooting = (u: Actor) => u.role === "admin" || hasAccess(u, "growth.shooting");

export type ShootingKind = "b2b" | "b2c";
export const isShootingKind = (v: unknown): v is ShootingKind => v === "b2b" || v === "b2c";

// A day can get a shooting while it is live and has not passed. Taking a shooting off is always allowed.
export function shootingProblem(day: { date: string; status: string }, today: string) {
  if (day.status === "cancelled" || day.status === "rejected") return "This day is cancelled.";
  if (day.date < today) return "This day has already passed.";
  return null;
}

// What the database trigger stores for a day before and after the change (shooting_snapshot()).
export type ShootingSnapshot = {
  date: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  status: string | null;
  format: string | null;
  title: string | null;
  cohort: string | null;
  session: string | null;
  day_number: string | null;
};

const time = (s: ShootingSnapshot) => (s.start_time && s.end_time ? `${fmtTime(s.start_time)} – ${fmtTime(s.end_time)}` : "—");
const day = (s: ShootingSnapshot) => (s.date ? fmtDate(s.date) : "—");
const text = (v: string | null) => (v && v.trim() ? v.trim() : "—");
const fmtFormat = (v: string | null) => (v === "online" ? "Online" : v === "offline" ? "Offline" : text(v));

// The changes that matter to a shooting crew, as [what, from, to]. A removed day is one line.
export function shootingChanges(change: "changed" | "deleted", before: ShootingSnapshot, after: ShootingSnapshot | null): [string, string, string][] {
  if (change === "deleted" || !after) return [["Day", day(before), "Removed from the system"]];
  const out: [string, string, string][] = [];
  if ((before.status === "cancelled") !== (after.status === "cancelled")) out.push(["Status", before.status === "cancelled" ? "Cancelled" : "Scheduled", after.status === "cancelled" ? "Cancelled" : "Scheduled"]);
  if (before.date !== after.date) out.push(["Date", day(before), day(after)]);
  if (before.start_time !== after.start_time || before.end_time !== after.end_time) out.push(["Time", time(before), time(after)]);
  if (text(before.location) !== text(after.location)) out.push(["Location", text(before.location), text(after.location)]);
  if ((before.format ?? null) !== (after.format ?? null)) out.push(["Format", fmtFormat(before.format), fmtFormat(after.format)]);
  return out;
}

// "EG Bank — Day 4" or "AI Copilot Diploma W19 — Session 2".
export function shootingTitle(kind: ShootingKind, s: ShootingSnapshot) {
  if (kind === "b2c") {
    const name = [s.title, s.cohort].filter(Boolean).join(" ");
    return `${name || "B2C session"}${s.session ? ` — ${s.session}` : s.day_number ? ` — Day ${s.day_number}` : ""}`;
  }
  return `${s.title ?? "Training"}${s.day_number ? ` — Day ${s.day_number}` : ""}`;
}
