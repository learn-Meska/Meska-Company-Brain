// B2C sessions: public cohorts (diplomas, programs) that Meska runs itself, uploaded by admins from the
// "B2C Sessions" Excel template on /admin/b2c and shown on the calendar as B2C trainings.
// Pure rules (no database) so the template check and every row's validation can be tested.
import { cleanMeetingLink } from "./location-edit";

// The template's columns, in order (sheet "B2C Sessions"). Weekday is a formula from Date and is ignored.
export const B2C_COLUMNS = ["Program", "Cohort", "Format", "Day #", "Session", "Date", "Weekday", "Start", "End", "Location", "Trainer", "Status", "Delivered"] as const;
// An optional last column (N): the Zoom link of an online session. Older files without it still upload.
export const B2C_LINK_COLUMN = "Zoom link";
export const B2C_SHEET = "B2C Sessions";
export const B2C_MAX_ROWS = 2000;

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

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]+/g, "");

// The first row must be the template's header, same columns in the same order.
export function headerProblem(headers: Cell[]): string | null {
  const got = headers.map(cellText);
  while (got.length && !got[got.length - 1]) got.pop();
  const missing = B2C_COLUMNS.filter((c) => !got.some((g) => norm(g) === norm(c)));
  if (missing.length) return `This isn't the B2C Sessions template: the column${missing.length > 1 ? "s" : ""} ${missing.map((c) => `"${c}"`).join(", ")} ${missing.length > 1 ? "are" : "is"} missing.`;
  const wrong = B2C_COLUMNS.findIndex((c, i) => norm(got[i] ?? "") !== norm(c));
  if (wrong >= 0) return `The columns aren't in the template's order: column ${String.fromCharCode(65 + wrong)} should be "${B2C_COLUMNS[wrong]}", not "${got[wrong] ?? ""}".`;
  const extra = got.length > B2C_COLUMNS.length && norm(got[B2C_COLUMNS.length]) !== norm(B2C_LINK_COLUMN) ? B2C_COLUMNS.length : got.length > B2C_COLUMNS.length + 1 ? B2C_COLUMNS.length + 1 : -1;
  if (extra >= 0) return `The template has columns A to M, plus an optional "${B2C_LINK_COLUMN}" in N; remove the extra column "${got[extra]}".`;
  return null;
}

const statusOf = (s: string): B2CStatus | null => (Object.keys(B2C_STATUS) as B2CStatus[]).find((k) => norm(B2C_STATUS[k]) === norm(s)) ?? (norm(s) === "pending" ? "awaiting_trainer" : null);
// "—", "-" or empty mean no location / no trainer yet
const optional = (s: string) => (/^[-–—\s]*$/.test(s) ? null : s);

export const isBlankRow = (cells: Cell[]) => cells.every((c) => !cellText(c));

// Reads one data row (cells A..M). rowNumber is the Excel row number, for the error message.
export function parseB2CRow(cells: Cell[], rowNumber: number): { row: B2CRow } | { error: string } {
  const at = (i: number) => cellText(cells[i]);
  const problems: string[] = [];
  const program = at(0);
  const cohort = at(1);
  const session = at(4);
  if (!program) problems.push("Program is empty");
  if (!cohort) problems.push("Cohort is empty");
  if (!session) problems.push("Session is empty");
  for (const [label, v] of [["Program", program], ["Cohort", cohort], ["Session", session], ["Location", at(9)], ["Trainer", at(10)]] as const) if (v.length > 200) problems.push(`${label} is over 200 characters`);
  const format = norm(at(2)) as B2CFormat;
  if (!B2C_FORMATS.includes(format)) problems.push(`Format must be Online or Offline, not "${at(2)}"`);
  const day = Number(at(3));
  if (!Number.isInteger(day) || day < 1 || day > 100) problems.push(`Day # must be a whole number from 1 to 100, not "${at(3)}"`);
  const date = cellDate(cells[5]);
  if (!date) problems.push(`Date "${at(5)}" isn't a date`);
  else if (date < "2020-01-01" || date > "2100-12-31") problems.push(`Date ${date} is out of range`);
  const start = cellTime(cells[7]);
  const end = cellTime(cells[8]);
  if (!start) problems.push(`Start "${at(7)}" isn't a time`);
  if (!end) problems.push(`End "${at(8)}" isn't a time`);
  if (start && end && end <= start) problems.push(`End (${end}) must be after Start (${start})`);
  const status = statusOf(at(11));
  if (!status) problems.push(`Status must be ${Object.values(B2C_STATUS).join(", ")}, not "${at(11)}"`);
  const deliveredText = norm(at(12));
  const delivered = deliveredText === "yes";
  if (deliveredText !== "yes" && deliveredText !== "no" && deliveredText !== "") problems.push(`Delivered must be Yes or No, not "${at(12)}"`);
  if (delivered && status && status !== "confirmed") problems.push(`Delivered is Yes, so Status must be Confirmed`);
  const link = cleanMeetingLink(at(13));
  if ("error" in link) problems.push(`Zoom link: ${link.error.replace(/^The Zoom link /, "it ")}`);
  if (problems.length) return { error: `Row ${rowNumber}: ${problems.join("; ")}.` };
  return {
    row: {
      program,
      cohort,
      format,
      day_number: day,
      session,
      date: date!,
      start_time: start!,
      end_time: end!,
      location: optional(at(9)),
      trainer_name: optional(at(10)),
      status: status!,
      delivered,
      ...("link" in link && link.link ? { meeting_link: link.link } : {}),
    },
  };
}

// A session is one day of one cohort: Program + Cohort + Day # appears once (re-uploading updates it).
export const sessionKey = (r: Pick<B2CRow, "program" | "cohort" | "day_number">) => `${r.program.toLowerCase()}|${r.cohort.toLowerCase()}|${r.day_number}`;

export type B2CCheck = { rows: B2CRow[]; errors: string[] };

// Checks the whole sheet: header first, then every non-blank row, then repeated sessions.
export function checkB2CSheet(sheet: Cell[][]): B2CCheck {
  if (!sheet.length) return { rows: [], errors: ["The sheet is empty."] };
  const head = headerProblem(sheet[0]);
  if (head) return { rows: [], errors: [head] };
  const rows: B2CRow[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  sheet.slice(1).forEach((cells, i) => {
    const rowNumber = i + 2;
    if (isBlankRow(cells)) return;
    const r = parseB2CRow(cells, rowNumber);
    if ("error" in r) return void errors.push(r.error);
    const key = sessionKey(r.row);
    if (seen.has(key)) return void errors.push(`Row ${rowNumber}: ${r.row.program} ${r.row.cohort} Day ${r.row.day_number} is already on row ${seen.get(key)}.`);
    seen.set(key, rowNumber);
    rows.push(r.row);
  });
  if (!rows.length && !errors.length) errors.push("The sheet has no sessions under the header.");
  if (rows.length + errors.length > B2C_MAX_ROWS) return { rows: [], errors: [`The sheet has more than ${B2C_MAX_ROWS} rows. Split it into smaller files.`] };
  return { rows, errors };
}

// Trainer names are matched to trainer profiles ignoring case and extra spaces; no match keeps the name only.
export const nameKey = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

// The sticky-note colour on the calendar, like bookings: delivered is green.
export const b2cNote = (r: Pick<B2CRow, "status" | "delivered">) => (r.delivered ? "delivered" : r.status);

// ---------- The trainer confirms ----------

export type B2CPrevious = { trainer_id: string | null; status: B2CStatus; trainer_asked_at: string | null; trainer_responded_at: string | null; trainer_comment: string | null };

// What an uploaded row saves about the trainer's confirmation. A new trainer on an upcoming session must confirm
// it themselves ("awaiting_trainer", emailed to confirm); the sheet can't mark it confirmed for them. Otherwise the
// trainer's earlier answer is kept.
export function b2cConfirmState(r: Pick<B2CRow, "status" | "delivered" | "date">, trainerId: string | null, prev: B2CPrevious | undefined, today: string) {
  const upcoming = !r.delivered && r.status !== "cancelled" && r.date >= today;
  if (trainerId && upcoming && (!prev || prev.trainer_id !== trainerId))
    return { status: "awaiting_trainer" as B2CStatus, trainer_asked_at: null, trainer_responded_at: null, trainer_comment: null };
  const same = !!prev && prev.trainer_id === trainerId;
  const status: B2CStatus = same && upcoming && trainerId && prev.status === "awaiting_trainer" && r.status === "confirmed" ? "awaiting_trainer" : r.status;
  return {
    status,
    trainer_asked_at: same ? prev.trainer_asked_at : null,
    trainer_responded_at: same ? prev.trainer_responded_at : null,
    trainer_comment: same ? prev.trainer_comment : null,
  };
}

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

// The cohort template: exactly the Create a cohort form's fields, one row per session of ONE cohort. Uploading it
// fills the form, which is then checked and created like a cohort typed by hand (readB2CCohort).
export const B2C_COHORT_SHEET = "B2C Cohort";
export const B2C_COHORT_COLUMNS = ["Course", "Cohort", "Session title", "Date", "Start", "End", "Format", "Zoom link", "Location", "Trainer"] as const;
export type B2CCohortFile = { program: string; cohort: string; sessions: B2CCohortRow[] };
export function parseB2CCohortSheet(rows: Cell[][], trainers: { id: string; full_name: string }[]): B2CCohortFile | { errors: string[] } {
  const head = (rows[0] ?? []).map((c) => cellText(c).trim());
  const wrong = B2C_COHORT_COLUMNS.findIndex((c, i) => (head[i] ?? "").toLowerCase() !== c.toLowerCase());
  if (wrong >= 0) return { errors: [`Row 1 must be the template's header: ${B2C_COHORT_COLUMNS.join(", ")}. Column ${String.fromCharCode(65 + wrong)} is "${head[wrong] ?? ""}", not "${B2C_COHORT_COLUMNS[wrong]}". Download the cohort template and copy your rows into it.`] };
  const byName = new Map(trainers.map((t) => [nameKey(t.full_name), t.id]));
  const errors: string[] = [];
  const sessions: B2CCohortRow[] = [];
  let program = "";
  let cohort = "";
  rows.slice(1).forEach((cells, k) => {
    const at = (i: number) => cellText(cells?.[i]).replace(/\s+/g, " ").trim();
    if (B2C_COHORT_COLUMNS.every((_, i) => !at(i))) return; // empty row
    const p: string[] = [];
    if (!program) program = at(0);
    if (!cohort) cohort = at(1);
    if (at(0) && at(0).toLowerCase() !== program.toLowerCase()) p.push(`Course "${at(0)}" differs from "${program}" (one cohort per file)`);
    if (at(1) && at(1).toLowerCase() !== cohort.toLowerCase()) p.push(`Cohort "${at(1)}" differs from "${cohort}" (one cohort per file)`);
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
    if (p.length) errors.push(`Row ${k + 2}: ${p.join("; ")}.`);
    else sessions.push({ session: at(2), date: date!, start_time: start!, end_time: end!, format: f, meeting_link: f === "online" ? at(7) : "", location: f === "offline" ? at(8) : "", trainer });
  });
  if (!errors.length && !program) errors.push("Add the course name in column A.");
  if (!errors.length && !cohort) errors.push("Add the cohort in column B.");
  if (!errors.length && sessions.length < B2C_COHORT_MIN) errors.push(`The file has ${sessions.length} session${sessions.length === 1 ? "" : "s"}; a cohort has at least ${B2C_COHORT_MIN}.`);
  if (!errors.length && sessions.length > B2C_COHORT_MAX) errors.push(`The file has ${sessions.length} sessions; a cohort has at most ${B2C_COHORT_MAX}.`);
  return errors.length ? { errors: errors.slice(0, 20) } : { program, cohort, sessions };
}
