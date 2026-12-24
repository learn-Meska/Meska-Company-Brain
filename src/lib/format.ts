export const SLOT_LABEL: Record<string, string> = {
  morning: "Morning (9 AM – 5 PM)",
  evening: "Evening (6 PM – 11 PM)",
};

export const STATUS_LABEL: Record<string, string> = {
  needs_trainer: "Needs a trainer",
  pending_approval: "Pending approval",
  rejected: "Rejected",
  awaiting_trainer: "Pending trainer confirmation",
  confirmed: "Confirmed",
  declined: "Declined by trainer",
  cancelled: "Cancelled",
};

export const ACTIVE_STATUSES = ["needs_trainer", "pending_approval", "awaiting_trainer", "confirmed"];

// A trainer is busy only where the hours overlap: 10:00–15:00 and 16:00–18:00 on one day are fine, 10:00–15:00 and
// 14:00–17:00 are not. Must match the overlap check in bookings_sync_locks() in the database. A lock whose booking
// times are unknown counts as overlapping.
export function hoursOverlap(aStart: string, aEnd: string, b: { start_time: string; end_time: string } | null | undefined) {
  if (!b) return true;
  return aStart.slice(0, 5) < b.end_time.slice(0, 5) && b.start_time.slice(0, 5) < aEnd.slice(0, 5);
}

// Must match slots_for() in the database
export function slotsFor(start: string, end: string): ("morning" | "evening")[] {
  const s = start.slice(0, 5);
  const e = end.slice(0, 5);
  const r: ("morning" | "evening")[] = [];
  if (s < "17:00" && e > "09:00") r.push("morning");
  if (s < "23:00" && e > "18:00") r.push("evening");
  return r;
}

export function fmtTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, "0")} ${ampm}`;
}

export function fmtDate(d: string, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" }) {
  return new Date(d + "T00:00:00").toLocaleDateString("en-GB", opts);
}

// Shown in Cairo time, so server (UTC on Vercel) and browser render the same text.
export function fmtDateTime(ts: string) {
  return new Date(ts).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

// Today's date in Cairo, whatever timezone the server runs in.
export function todayISO() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
}

// The time now in Cairo as "HH:MM" (24-hour), comparable with a booking's start time.
export function nowTimeCairo() {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  return `${p.find((x) => x.type === "hour")!.value}:${p.find((x) => x.type === "minute")!.value}`;
}

export const ordinal =(n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
// The monthly availability deadline as a usable day (1–28), whatever is stored in settings.
export const deadlineDay = (v: unknown) => Math.min(28, Math.max(1, Math.round(Number(v)) || 25));

export const isMonth =(m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
export const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}

// Turns database errors raised by triggers into messages people can act on
export function friendlyError(msg: string | undefined) {
  if (!msg) return "Something went wrong.";
  if (msg.includes("slot_already_booked")) return "This trainer already has a training at an overlapping time that day.";
  if (msg.includes("trainer_not_available")) return "The trainer hasn't marked themselves available for that slot.";
  if (msg.includes("cofacilitator_already_booked")) return "The co-facilitator is already booked in that slot. Change or remove the co-facilitator.";
  if (msg.includes("shadower_already_booked")) return "A shadower is already booked in that slot. Change or remove that shadower.";
  if (/bookings_shadowers_alone|bookings_cofacilitator_alone/.test(msg)) return "One person can't have two roles on the same day.";
  if (msg.includes("time_outside_slots")) return "The time must fall within the Morning (9 AM – 5 PM) or Evening (6 PM – 11 PM) slot.";
  if (msg.includes("already booked for this day")) return "You are already booked for this day.";
  // Postgres/PostgREST internals (constraint names, columns, casts) mean nothing to people and reveal the schema.
  if (/violates|constraint|column|relation|syntax|invalid input|permission denied|JSON|PGRST|duplicate key|null value/i.test(msg)) {
    console.error("[db error]", msg);
    return "Something went wrong saving that. Please refresh and try again.";
  }
  return msg;
}

export const AUDIT_LABEL: Record<string, string> = {
  collection_followup_sent: "Collection follow-up sent",
  collections_report_sent: "Weekly collections email sent",
  feature_requested: "Feature requested or problem reported",
  feature_request_answered: "Feature request answered",
  feature_request_merged: "Feature request merged",
  client_email_confirmed: "Client email confirmed, to be sent on its own",
  client_email_cancelled: "Client email unscheduled",
  client_email_sent: "Client email sent",
  client_email_ticked: "Client email box ticked or cleared by hand",
  shooting_booked: "Video shooting booked",
  shooting_cancelled: "Video shooting cancelled",
  b2c_imported: "B2C sessions uploaded",
  transcript_uploaded: "Session transcript added",
  weekly_schedule_sent: "Weekly schedule sent to trainers",
  ops_reminders_sent: "Daily reminders sent (no trainer, no audio)",
  overlap_alerted: "Trainer time clash emailed",
  b2c_trainer_assigned: "B2C trainer assigned",
  b2c_trainer_changed: "B2C trainer changed",
  b2c_trainer_removed: "B2C trainer removed",
  b2c_cofacilitator_assigned: "B2C co-facilitator chosen",
  b2c_cofacilitator_removed: "B2C co-facilitator removed",
  b2c_shadower_assigned: "B2C shadower added",
  b2c_shadower_removed: "B2C shadower removed",
  b2c_backup_set: "B2C backup trainers set",
  b2c_content_uploaded: "B2C content shared",
  b2c_content_removed: "B2C content removed",
  b2c_audio_uploaded: "B2C audio added",
  b2c_audio_removed: "B2C audio removed",
  b2c_location_changed: "B2C location changed",
  location_changed: "Location changed",
  b2c_session_created: "B2C session created",
  b2c_removed: "B2C cohort removed",
  participants_updated: "Participant list added or replaced",
  change_requested: "Change requested (Growth)",
  change_request_resolved: "Change request answered",
  change_request_withdrawn: "Change request withdrawn",
  team_feedback_added: "Team feedback added",
  team_feedback_deleted: "Team feedback removed",
  booking_created: "Trainer booked",
  training_requested: "Training requested (Growth)",
  trainer_assigned: "Trainer assigned",
  trainer_phase_set: "Trainer moved to another phase",
  cofacilitator_assigned: "Co-facilitator assigned",
  cofacilitator_removed: "Co-facilitator removed",
  shadower_assigned: "Shadower assigned",
  shadower_removed: "Shadower removed",
  backup_set: "Backup trainers set",
  trainer_tier_set: "Trainer tier set by hand",
  booking_approved: "Booking approved",
  booking_rejected: "Booking rejected",
  booking_confirmed: "Trainer confirmed",
  booking_declined: "Trainer declined",
  booking_edited: "Booking edited",
  booking_cancelled: "Booking cancelled",
  material_uploaded: "Material uploaded",
  content_uploaded: "Content file uploaded",
  content_submitted: "Content submitted",
  content_review_requested: "Content sent for approval",
  content_review_returned: "Content sent back for changes",
  trainer_created: "Trainer profile created",
  trainer_invited: "Trainer invited",
  trainer_deleted: "Trainer profile deleted",
  team_member_added: "Team member added",
  team_member_removed: "Team member removed",
  feedback_email_changed: "Feedback emails turned on or off",
  feedback_settings_changed: "Feedback form changed",
  access_invited: "Access sent for confirmation",
  access_accepted: "Access confirmed",
  training_deleted: "Training deleted",
  team_admin_changed: "Portal access changed",
  feedback_imported: "Feedback imported",
  availability_submitted: "Availability submitted",
  brief_submitted: "Training delivered / brief submitted",
  training_reopened: "Delivered training reopened",
  audio_uploaded: "Training audio added",
  trainer_removed: "Trainer removed to reassign",
  compensation_added: "Compensation line added",
  compensation_updated: "Compensation line edited",
  compensation_deleted: "Compensation line deleted",
};

// Training start in Cairo time.
const cairoOffset = (at: Date) => new Date(at.toLocaleString("en-US", { timeZone: "Africa/Cairo" })).getTime() - new Date(at.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
export function cairoStart(date: string, time: string) {
  const wall = new Date(`${date}T${time.slice(0, 5)}:00Z`);
  const first = new Date(wall.getTime() - cairoOffset(wall));
  // Re-check the offset at the real instant so DST-change nights come out right.
  return new Date(wall.getTime() - cairoOffset(first));
}

// Trainers see the program name as soon as they are assigned (it used to be hidden until 2 days before).
// Kept as one function so every place that shows a program name to a trainer still goes through it.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the argument stays so callers don't change
export function programVisible(_b?: { date: string; start_time: string }) {
  return true;
}
export function trainerTitle(b: { program_name: string; day_number: number; date: string; start_time: string }) {
  return `${programVisible(b) ? b.program_name : "Meska AI training"} — Day ${b.day_number}`;
}

// Participant feedback form: open from the training's start until 6 hours after it ends (Cairo time).
export const FEEDBACK_HOURS_AFTER = 6;
export function feedbackWindow(b: { date: string; start_time: string; end_time: string }) {
  const opens = cairoStart(b.date, b.start_time);
  const closes = new Date(cairoStart(b.date, b.end_time).getTime() + FEEDBACK_HOURS_AFTER * 3_600_000);
  return { opens, closes };
}
export const isPast = (d: Date) => Date.now() > d.getTime();
export const isFuture = (d: Date) => Date.now() < d.getTime();
