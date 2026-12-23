// Emails to the client's point of contact about a training's dates: the welcome with the confirmed dates, and
// the reminder the day before Day 1. The rules, without a database, so they can be tested.

import { daysUntil } from "./certificate";
import { fmtDate, fmtTime } from "./format";

export type ClientEmailKind = "confirmation" | "reminder";
export const isKind = (v: unknown): v is ClientEmailKind => v === "confirmation" || v === "reminder";
export const KIND_LABEL: Record<ClientEmailKind, string> = { confirmation: "Dates confirmation", reminder: "Day-before reminder" };

// The confirmation must be out at least SLA_DAYS before Day 1; whoever approves it is reminded daily from
// REMIND_DAYS before. The day-before reminder is ready to approve REMINDER_READY_DAYS before Day 1.
export const SLA_DAYS = 3;
export const REMIND_DAYS = 4;
export const REMINDER_READY_DAYS = 2;
// The daily job (vercel.json) that sends what was approved runs at about this time in Cairo.
export const SEND_TIME = "09:00";

export const addDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);
export const sendBy = (firstDate: string) => addDays(firstDate, -SLA_DAYS);

export type ClientDay = { date: string; start_time: string; end_time: string; location: string | null; meeting_link: string | null; status: string; trainer: string | null };

const PENDING_PLACE = /not confirmed|to be confirmed|to be announced|\b(tbc|tbd|tba)\b/i;
const URL_ONLY = /^https?:\/\/\S+$/;
export const isOnline = (d: Pick<ClientDay, "location" | "meeting_link">) => !!d.meeting_link || /\b(online|virtual|zoom|teams)\b|zoom\.us|meet\.google/i.test(d.location ?? "");

// What the client needs to get to the day: the link when it's online, the address when it isn't. Null when missing.
export function placeOf(d: Pick<ClientDay, "location" | "meeting_link">): string | null {
  if (d.meeting_link) return `[Join online](${d.meeting_link})`;
  const l = (d.location ?? "").replace(/[|\n]+/g, " ").trim();
  if (isOnline(d)) return URL_ONLY.test(l) ? `[Join online](${l})` : null;
  if (!l || PENDING_PLACE.test(l)) return null;
  return URL_ONLY.test(l) ? `[Open the map](${l})` : l;
}
const placeText = (d: ClientDay) => placeOf(d) ?? (isOnline(d) ? "Online (we'll send you the link before the training)" : "To be confirmed");

// The dates, times and places as told to the client: if this changes, the client has to hear about it. A Zoom link
// added later isn't a change (the reminder carries it).
export const daysSignature = (days: ClientDay[]) => JSON.stringify(days.map((d) => [d.date, d.start_time.slice(0, 5), d.end_time.slice(0, 5), isOnline(d) ? "online" : (d.location ?? "").trim()]));

// Hours ahead of Cairo in Riyadh that day (Egypt has summer time, Saudi Arabia doesn't).
function riyadhAhead(date: string) {
  const at = new Date(`${date}T12:00:00Z`);
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at));
  return hour("Asia/Riyadh") - hour("Africa/Cairo");
}
const shift = (t: string, n: number) => `${String((Number(t.slice(0, 2)) + n) % 24).padStart(2, "0")}:${t.slice(3, 5)}`;
export const isSaudi = (text: string) => /\bksa\b|saudi|riyadh|jeddah|dammam|khobar/i.test(text);

export function timeText(d: Pick<ClientDay, "date" | "start_time" | "end_time">, saudi: boolean) {
  const range = (n: number) => `${fmtTime(shift(d.start_time, n))} – ${fmtTime(shift(d.end_time, n))}`;
  return saudi ? `${range(riyadhAhead(d.date))} KSA (${range(0)} Cairo)` : range(0);
}

// ---------- The texts ----------

export type ClientTraining = { client: string; program: string; contactName: string; needs: string | null; days: ClientDay[] };

const TITLES = /^(mr|mrs|ms|miss|dr|eng|prof)\.?$/i;
export function firstName(full: string) {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "there";
  return TITLES.test(parts[0]) && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0];
}

const long = (iso: string) => fmtDate(iso, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const SIGN = "Best regards,\n**The Meska AI Team**";
const prepare = (t: ClientTraining, d: ClientDay[]) =>
  t.needs?.trim() || (d.every(isOnline) ? "Please make sure each attendee has a laptop and a stable internet connection." : "Please make sure each attendee has a laptop, and that the room has internet access and a screen.");

// changed: the client already has a confirmation with other dates.
export function confirmationDraft(t: ClientTraining, changed = false) {
  const saudi = isSaudi([t.client, t.program, ...t.days.map((d) => d.location ?? "")].join(" "));
  const places = new Set(t.days.map(placeText));
  const one = places.size === 1;
  const n = t.days.length;
  const table = [
    `| Day | Date | Time |${one ? "" : " Location |"}`,
    ...t.days.map((d, i) => `| ${i + 1} | ${long(d.date)} | ${timeText(d, saudi)} |${one ? "" : ` ${placeText(d)} |`}`),
  ].join("\n");
  const facts = [`**Program:** ${t.program}`, `**Duration:** ${n} day${n === 1 ? "" : "s"}`, ...(one ? [`**Location:** ${[...places][0]}`] : [])].join("\n");
  const body = [
    `Dear ${firstName(t.contactName)},`,
    changed
      ? `The dates of your training with Meska AI have been updated. Please use the schedule below; it replaces the one we sent you before.`
      : `Welcome to Meska AI! We're delighted to have **${t.client}** with us, and your training is now confirmed.`,
    facts,
    table,
    `**Before we start**\n${prepare(t, t.days)}`,
    "If anything needs to change, just reply to this email and we'll take care of it.",
    changed ? "Thank you, and we look forward to seeing your team." : "We look forward to meeting your team!",
    SIGN,
  ].join("\n\n");
  return { subject: changed ? `Updated dates for your Meska AI training: ${t.program}` : `Welcome to Meska AI: your confirmed training ${n === 1 ? "date" : "dates"}`, body };
}

export function reminderDraft(t: ClientTraining) {
  const d = t.days[0];
  const saudi = isSaudi([t.client, t.program, ...t.days.map((x) => x.location ?? "")].join(" "));
  const day = fmtDate(d.date, { weekday: "long", day: "numeric", month: "long" });
  const facts = [
    `**Program:** ${t.program}`,
    `**${t.days.length > 1 ? "Day 1" : "Date"}:** ${long(d.date)}`,
    `**Time:** ${timeText(d, saudi)}`,
    `**Location:** ${placeText(d)}`,
    // a trainer who hasn't confirmed may still change
    ...(d.trainer && d.status === "confirmed" ? [`**Trainer:** ${d.trainer}`] : []),
  ].join("\n");
  const body = [
    `Dear ${firstName(t.contactName)},`,
    `A friendly reminder that your training with Meska AI starts on **${day}**.`,
    facts,
    `**Before we start**\n${prepare(t, [d])}${isOnline(d) ? " Joining 10 minutes early helps us start on time." : ""}`,
    "If you need anything before then, just reply to this email.",
    "See you soon!",
    SIGN,
  ].join("\n\n");
  return { subject: `Reminder: your Meska AI training starts on ${day}`, body };
}

export const headingOf = (kind: ClientEmailKind, changed = false) => (kind === "reminder" ? "Your training is about to start" : changed ? "Your updated training dates" : "Your training is confirmed");

// ---------- Where each email stands ----------

export type EmailRow = { approved_at: string | null; approved_signature: string | null; sent_at: string | null; days_signature: string | null } | null;

export type Stage = "waiting" | "missing" | "ready" | "late" | "scheduled" | "sent" | "changed" | "later" | "skipped";
export const STAGE_LABEL: Record<Stage, string> = {
  waiting: "Waiting for trainer",
  missing: "Missing info",
  ready: "Ready for your OK",
  late: "Late",
  scheduled: "Scheduled",
  sent: "Sent",
  changed: "Dates changed",
  later: "Not due yet",
  skipped: "Not needed",
};

export type StageInput = { today: string; days: ClientDay[]; contactEmail: string; confirmation: EmailRow; reminder: EmailRow };

// An approval counts only for the dates it was given for.
const approved = (r: EmailRow, sig: string) => !!r?.approved_at && r.approved_signature === sig;
const allConfirmed = (days: ClientDay[]) => days.length > 0 && days.every((d) => d.status === "confirmed");

// Days whose assigned trainer hasn't answered yet. A warning, never a blocker: a manager may tell the client anyway.
export const unanswered = (days: Pick<ClientDay, "status">[]) => days.filter((d) => d.status === "awaiting_trainer").length;
// Days nobody is assigned to (also after a trainer declines): these do stop the emails.
export const withoutTrainer = (days: Pick<ClientDay, "status">[]) => days.filter((d) => d.status !== "confirmed" && d.status !== "awaiting_trainer").length;

// What stops each email from being sent, in words ("the client's email").
export function blockers(kind: ClientEmailKind, s: Pick<StageInput, "days" | "contactEmail">) {
  const out: string[] = [];
  const open = withoutTrainer(s.days);
  if (open) out.push(`a trainer on ${open} day${open === 1 ? "" : "s"}`);
  if (!s.contactEmail) out.push("the client's contact email");
  if (kind === "reminder" && s.days[0] && !placeOf(s.days[0])) out.push(isOnline(s.days[0]) ? "the meeting link for Day 1" : "the location of Day 1");
  return out;
}

export function confirmationStage(s: StageInput): Stage {
  const sig = daysSignature(s.days);
  const r = s.confirmation;
  if (r?.sent_at && r.days_signature === sig) return "sent";
  if (approved(r, sig)) return "scheduled";
  if (r?.sent_at) return allConfirmed(s.days) ? "changed" : "waiting";
  if (s.today > sendBy(s.days[0].date)) return "late";
  if (!allConfirmed(s.days)) return "waiting";
  return s.contactEmail ? "ready" : "missing";
}

export function reminderStage(s: StageInput): Stage {
  const sig = daysSignature(s.days);
  const left = daysUntil(s.today, s.days[0].date);
  if (s.reminder?.sent_at && (left <= 0 || s.reminder.days_signature === sig)) return "sent";
  if (left <= 0) return "skipped";
  // a confirmation sent the day before Day 1 is itself the reminder
  const told = s.confirmation?.sent_at?.slice(0, 10);
  if (told && told >= addDays(s.days[0].date, -1)) return "skipped";
  if (approved(s.reminder, sig)) return "scheduled";
  if (!told || left > REMINDER_READY_DAYS) return "later";
  return blockers("reminder", s).length ? "missing" : "ready";
}

// When an approved email goes out on its own: the confirmation with the next daily job, the reminder with the one
// on the day before Day 1. Null: that moment has passed, so it goes out at once.
export function autoSendOn(kind: ClientEmailKind, firstDate: string, today: string, now: string): string | null {
  const next = now < SEND_TIME ? today : addDays(today, 1);
  const on = kind === "confirmation" ? next : addDays(firstDate, -1) > next ? addDays(firstDate, -1) : next;
  return on < firstDate ? on : null;
}

// The daily "these still need you" email: the confirmation from REMIND_DAYS before Day 1, the reminder on the day before.
export function needsNudge(kind: ClientEmailKind, stage: Stage, left: number) {
  if (left <= 0) return false;
  if (kind === "reminder") return left === 1 && (stage === "ready" || stage === "missing");
  return left <= REMIND_DAYS && ["waiting", "missing", "ready", "late", "changed"].includes(stage);
}
