// B2C sessions: public cohorts (diplomas, programs) that Meska runs itself, uploaded by admins from the
// "B2C Sessions" Excel template on /admin/b2c and shown on the calendar as B2C trainings.
// Pure rules (no database) so the template check and every row's validation can be tested.
import { cleanMeetingLink } from "./location-edit";

// The template's columns, in order (sheet "B2C Sessions"). Weekday is a formula from Date and is ignored.

export const B2C_STATUS = {
  confirmed: "Confirmed",
  awaiting_trainer: "Awaiting trainer",
  needs_trainer: "Needs trainer",
  cancelled: "Cancelled",
} as const;
export type B2CStatus = keyof typeof B2C_STATUS;
export const B2C_FORMATS = ["online", "offline"] as const;
export type B2CFormat = (typeof B2C_FORMATS)[number];

export type B2CRow = {
  program: string;
  cohort: string;
  format: B2CFormat;
  day_number: number;
  session: string;
  date: string; // YYYY-MM-DD
  start_time: string; // HH:MM
  end_time: string; // HH:MM
  location: string | null;
  trainer_name: string | null;
  status: B2CStatus;
  delivered: boolean;
  // only when the file has a Zoom link for the session (an empty cell keeps a link set in the app)
  meeting_link?: string | null;
};

// A cell as the Excel reader gives it: text, number, date, a formula ({ result }) or rich text.
export type Cell = unknown;

const pad = (n: number) => String(n).padStart(2, "0");

export function cellText(c: Cell): string {
  if (c == null) return "";
  if (typeof c === "string") return c.replace(/\s+/g, " ").trim();
  if (typeof c === "number" || typeof c === "boolean") return String(c);
  if (c instanceof Date) return c.toISOString();
  if (typeof c === "object") {
    const o = c as { result?: unknown; richText?: { text: string }[]; text?: unknown };
    if (Array.isArray(o.richText)) return cellText(o.richText.map((r) => r.text).join(""));
    if ("result" in o) return cellText(o.result);
    if ("text" in o) return cellText(o.text);
  }
  return "";
}

const unwrap = (c: Cell): Cell => (c && typeof c === "object" && !(c instanceof Date) && "result" in (c as object) ? (c as { result: unknown }).result : c);

const realDate = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};

// Excel dates arrive as Date (midnight UTC), an Excel serial number, or text (2026-11-01, 1/11/2026 is day/month).
export function cellDate(c: Cell): string | null {
  const v = unwrap(c);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return realDate(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return realDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  const s = cellText(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return realDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return realDate(+m[3], +m[2], +m[1]);
  return null;
}

// Excel times arrive as Date on 30 Dec 1899 (UTC), a fraction of a day, or text ("7:00 PM", "19:00").
export function cellTime(c: Cell): string | null {
  const v = unwrap(c);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
  if (typeof v === "number" && v >= 0 && v < 1) {
    const mins = Math.round(v * 24 * 60);
    return mins >= 24 * 60 ? null : `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  }
  const m = cellText(v).match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([AaPp][Mm])?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0);
  }
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null;
}

// Trainer names are matched to trainer profiles ignoring case and extra spaces.
export const nameKey = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

// The sticky-note colour on the calendar, like bookings: delivered is green.
export const b2cNote = (r: Pick<B2CRow, "status" | "delivered">) => (r.delivered ? "delivered" : r.status);

// ---------- Creating one session by hand (/admin/b2c) ----------

export type B2CNewSession = Omit<B2CRow, "trainer_name" | "status" | "delivered"> & { meeting_link: string | null };

// The "Create a session" form: the same rules as a sheet row. Online sessions can have a Zoom link;
// offline ones need their location.
export function readB2CSession(v: Record<string, unknown>): { session: B2CNewSession } | { error: string } {
  const t = (k: string) => (typeof v[k] === "string" ? (v[k] as string).replace(/\s+/g, " ").trim() : "");
  const problems: string[] = [];
  const program = t("program");
  const cohort = t("cohort");
  const session = t("session");
  if (!program) problems.push("the course name");
  if (!cohort) problems.push("the cohort");
  if (!session) problems.push("the session name");
  if (problems.length) return { error: `Add ${problems.join(", ")}.` };
  for (const [label, x] of [["Course name", program], ["Cohort", cohort], ["Session", session], ["Location", t("location")]] as const) if (x.length > 200) return { error: `${label} is over 200 characters.` };
  const format = t("format") as B2CFormat;
  if (!B2C_FORMATS.includes(format)) return { error: "Choose Online or Offline." };
  const day = Number(t("day_number"));
  if (!Number.isInteger(day) || day < 1 || day > 100) return { error: "The day number must be a whole number from 1 to 100." };
  const date = cellDate(t("date"));
  if (!date || date < "2020-01-01" || date > "2100-12-31") return { error: "Choose the date." };
  const start = cellTime(t("start_time"));
  const end = cellTime(t("end_time"));
  if (!start || !end) return { error: "Choose the start and end time." };
  if (end <= start) return { error: "The end time must be after the start time." };
  const location = optional(t("location"));
  const link = cleanMeetingLink(t("meeting_link"));
  if ("error" in link) return link;
  if (format === "offline" && !location) return { error: "Add the location of an offline session." };
  return {
    session: { program, cohort, format, day_number: day, session, date, start_time: start, end_time: end, location: format === "online" ? (location ?? "Online") : location, meeting_link: format === "online" ? link.link : null },
  };
}

// A whole cohort created by hand: the course and cohort are shared, and each session has its own title, date, time,
// format (a cohort can mix online and offline days), Zoom link or location, and (optional) trainer. A cohort always has several sessions. They are numbered in date order
// from `first_day` (1 for a new cohort, or the day after the last one when adding to a cohort).
export const B2C_COHORT_MIN = 2;
export const B2C_COHORT_MAX = 60;
export type B2CCohortRow = { session: string; date: string; start_time: string; end_time: string; trainer: string; format: string; location: string; meeting_link: string };
export function readB2CCohort(
  shared: Record<string, unknown>,
  rows: B2CCohortRow[],
): { sessions: (B2CNewSession & { trainer: string | null })[] } | { error: string } {
  if (rows.length < B2C_COHORT_MIN) return { error: `A cohort has at least ${B2C_COHORT_MIN} sessions. Choose the number of sessions.` };
  if (rows.length > B2C_COHORT_MAX) return { error: `A cohort has at most ${B2C_COHORT_MAX} sessions.` };
  const first = Number(typeof shared.first_day === "string" ? shared.first_day : shared.first_day ?? 1);
  if (!Number.isInteger(first) || first < 1 || first + rows.length - 1 > 100) return { error: "The first day number must be a whole number, and the last day can't go past 100." };
  const read: (B2CNewSession & { trainer: string | null })[] = [];
  for (const [i, r] of rows.entries()) {
    const one = readB2CSession({ ...shared, ...r, day_number: String(first) });
    if ("error" in one) return { error: `Session ${i + 1}: ${one.error}` };
    read.push({ ...one.session, trainer: r.trainer.trim() || null });
  }
  const order = read.map((s, i) => ({ s, i })).sort((a, b) => (a.s.date + a.s.start_time).localeCompare(b.s.date + b.s.start_time) || a.i - b.i);
  for (let k = 1; k < order.length; k++) {
    const [a, b] = [order[k - 1], order[k]];
    if (a.s.date === b.s.date && b.s.start_time < a.s.end_time) return { error: `Sessions ${a.i + 1} and ${b.i + 1} overlap on the same day. Change one of their times.` };
  }
  return { sessions: order.map(({ s }, k) => ({ ...s, day_number: first + k })) };
}

// "—", "-" or empty mean no location
const optional = (s: string) => (/^[-–—\s]*$/.test(s) ? null : s);

// The B2C template: exactly the Create a cohort form's fields, one row per session. A file can hold several cohorts
// (rows grouped by Course + Cohort); each is checked and created like a cohort typed by hand (readB2CCohort).
export const B2C_COHORT_SHEET = "B2C Sessions";
export const B2C_COHORT_COLUMNS = ["Course", "Cohort", "Session title", "Date", "Start", "End", "Format", "Zoom link", "Location", "Trainer"] as const;
export const B2C_MAX_ROWS = 2000;
export type B2CCohortFile = { program: string; cohort: string; sessions: (B2CCohortRow & { row: number })[] };
export function parseB2CSessionsSheet(rows: Cell[][], trainers: { id: string; full_name: string }[]): { cohorts: B2CCohortFile[] } | { errors: string[] } {
  const head = (rows[0] ?? []).map((c) => cellText(c).trim());
  const wrong = B2C_COHORT_COLUMNS.findIndex((c, i) => (head[i] ?? "").toLowerCase() !== c.toLowerCase());
  if (wrong >= 0) return { errors: [`Row 1 must be the template's header: ${B2C_COHORT_COLUMNS.join(", ")}. Column ${String.fromCharCode(65 + wrong)} is "${head[wrong] ?? ""}", not "${B2C_COHORT_COLUMNS[wrong]}". Download the template and copy your rows into it.`] };
  if (rows.length > B2C_MAX_ROWS + 1) return { errors: [`The sheet has more than ${B2C_MAX_ROWS} rows. Split it into smaller files.`] };
  const byName = new Map(trainers.map((t) => [nameKey(t.full_name), t.id]));
  const errors: string[] = [];
  const cohorts = new Map<string, B2CCohortFile>();
  rows.slice(1).forEach((cells, k) => {
    const at = (i: number) => cellText(cells?.[i]).replace(/\s+/g, " ").trim();
    if (B2C_COHORT_COLUMNS.every((_, i) => !at(i))) return; // empty row
    const n = k + 2;
    const p: string[] = [];
    if (!at(0)) p.push("Course is empty");
    if (!at(1)) p.push("Cohort is empty");
    const date = cellDate(cells?.[3]);
    if (!date) p.push(`Date "${at(3)}" isn't a date`);
    const start = cellTime(cells?.[4]);
    const end = cellTime(cells?.[5]);
    if (!start) p.push(`Start "${at(4)}" isn't a time`);
    if (!end) p.push(`End "${at(5)}" isn't a time`);
    const f = at(6).toLowerCase();
    if (f !== "online" && f !== "offline") p.push(`Format must be Online or Offline, not "${at(6)}"`);
    let trainer = "";
    if (at(9)) {
      trainer = byName.get(nameKey(at(9))) ?? "";
      if (!trainer) p.push(`Trainer "${at(9)}" isn't an active trainer profile (leave it empty for "Needs a trainer")`);
    }
    if (p.length) return void errors.push(`Row ${n}: ${p.join("; ")}.`);
    const key = `${at(0).toLowerCase()}|${at(1).toLowerCase()}`;
    const c = cohorts.get(key) ?? { program: at(0), cohort: at(1), sessions: [] };
    c.sessions.push({ row: n, session: at(2), date: date!, start_time: start!, end_time: end!, format: f, meeting_link: f === "online" ? at(7) : "", location: f === "offline" ? at(8) : "", trainer });
    cohorts.set(key, c);
  });
  if (!errors.length && !cohorts.size) errors.push("The sheet has no sessions under the header.");
  for (const c of errors.length ? [] : cohorts.values()) {
    // an empty title is the session's place in the cohort, like the form's default
    c.sessions.forEach((x, i) => (x.session ||= `Session ${i + 1}`));
    if (c.sessions.length < B2C_COHORT_MIN) errors.push(`${c.program} ${c.cohort} has ${c.sessions.length} session in the file (row ${c.sessions[0].row}); a cohort has at least ${B2C_COHORT_MIN}.`);
    if (c.sessions.length > B2C_COHORT_MAX) errors.push(`${c.program} ${c.cohort} has ${c.sessions.length} sessions; a cohort has at most ${B2C_COHORT_MAX}.`);
  }
  return errors.length ? { errors: errors.slice(0, 50) } : { cohorts: [...cohorts.values()] };
}

// The same template uploaded inside the Create a cohort form: it must hold exactly one cohort.
export function parseB2CCohortSheet(rows: Cell[][], trainers: { id: string; full_name: string }[]): B2CCohortFile | { errors: string[] } {
  const r = parseB2CSessionsSheet(rows, trainers);
  if ("errors" in r) return r;
  if (r.cohorts.length > 1) return { errors: [`The file has ${r.cohorts.length} cohorts (${r.cohorts.map((c) => `${c.program} ${c.cohort}`).join(", ")}). Fill the form with one cohort, or upload the file under Upload sessions.`] };
  return r.cohorts[0];
}
