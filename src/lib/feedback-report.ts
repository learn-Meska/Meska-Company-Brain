// The admins' feedback dashboard, downloads and emails, over B2B days and B2C sessions alike.
// Pure rules, tested in tests/feedback-report.test.ts.
import { answersOf, type Answer, type ResponseRow } from "./feedback-form";
import { nps } from "./survey";

export type FeedbackKind = "b2b" | "b2c";
export type SessionResponse = ResponseRow & { id: string; created_at: string };
export type FeedbackSession = {
  kind: FeedbackKind;
  id: string;
  // B2B: the client and program. B2C: the program and cohort.
  client: string | null;
  program: string;
  // "Day 2" or the B2C session's name
  label: string;
  trainerId: string | null;
  trainerName: string | null;
  date: string;
  start_time: string;
  end_time: string;
  emailedAt: string | null;
  responses: SessionResponse[];
};

export type FeedbackFilter = { type: FeedbackKind | ""; trainer: string; program: string; from: string; to: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined | null) => (typeof v === "string" ? v : "");
export function readFilter(p: Record<string, string | string[] | undefined>): FeedbackFilter {
  const type = one(p.type);
  const date = (v: string) => (ISO.test(v) ? v : "");
  return { type: type === "b2b" || type === "b2c" ? type : "", trainer: one(p.trainer), program: one(p.program), from: date(one(p.from)), to: date(one(p.to)) };
}
export function filterQuery(f: FeedbackFilter) {
  const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  return q ? `?${q}` : "";
}

// A trainer with no profile (some B2C sessions) is followed by name.
export const trainerKey = (s: Pick<FeedbackSession, "trainerId" | "trainerName">) => s.trainerId ?? (s.trainerName ? `name:${s.trainerName}` : "none");
export const programKey = (s: Pick<FeedbackSession, "client" | "program">) => (s.client && s.client !== s.program ? `${s.client} · ${s.program}` : s.program);
export const sessionTitle = (s: Pick<FeedbackSession, "client" | "program" | "label">) => `${programKey(s)} — ${s.label}`;

export function applyFilter(sessions: FeedbackSession[], f: FeedbackFilter) {
  return sessions.filter(
    (s) =>
      (!f.type || s.kind === f.type) &&
      (!f.trainer || trainerKey(s) === f.trainer) &&
      (!f.program || programKey(s) === f.program) &&
      (!f.from || s.date >= f.from) &&
      (!f.to || s.date <= f.to),
  );
}

const scoresOf = (sessions: Pick<FeedbackSession, "responses">[]) => sessions.flatMap((s) => s.responses.map((r) => r.recommend).filter((x): x is number => x != null));
export const sessionNps = (s: Pick<FeedbackSession, "responses">) => nps(scoresOf([s]));
// How many people gave each score, 0 to 10.
export const scoreCounts = (sessions: Pick<FeedbackSession, "responses">[]) => {
  const all = scoresOf(sessions);
  return Array.from({ length: 11 }, (_, n) => all.filter((s) => s === n).length);
};

export type Group = { key: string; label: string; sessions: number; responses: number; nps: number | null };
export function groupBy(sessions: FeedbackSession[], key: (s: FeedbackSession) => string, label: (s: FeedbackSession) => string): Group[] {
  const by = new Map<string, FeedbackSession[]>();
  for (const s of sessions) by.set(key(s), [...(by.get(key(s)) ?? []), s]);
  return [...by.entries()].map(([k, list]) => ({
    key: k,
    label: label(list[0]),
    sessions: list.length,
    responses: list.reduce((n, s) => n + s.responses.length, 0),
    nps: nps(scoresOf(list)),
  }));
}

// Every written answer, newest first.
export function comments(sessions: FeedbackSession[]) {
  return sessions
    .flatMap((s) =>
      s.responses.flatMap((r) =>
        answersOf(r)
          .filter((a) => a.type === "text" && typeof a.value === "string" && a.value.trim())
          .map((a) => ({ key: `${r.id}:${a.id}`, session: s, question: a.label, text: (a.value as string).trim(), recommend: r.recommend, at: r.created_at })),
      ),
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}

export const answerText = (a: Answer | undefined) => {
  const v = a?.value;
  return v == null || v === "" ? null : v === true ? "Yes" : v === false ? "No" : v;
};

// One row per answer sent, one column per question. A question edited later keeps its column (its newest wording).
export function responseTable(responses: SessionResponse[]) {
  const columns = new Map<string, string>();
  const parsed = [...responses].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => {
    const by = new Map<string, Answer>();
    for (const a of answersOf(r)) {
      const k = `${a.id}:${a.type}`;
      columns.set(k, a.label);
      by.set(k, a);
    }
    return { r, by };
  });
  const keys = [...columns.keys()];
  return {
    columns: keys.map((k) => columns.get(k)!),
    rows: parsed.map(({ r, by }) => ({ id: r.id, at: r.created_at, values: keys.map((k) => answerText(by.get(k))) })),
  };
}

// Old sessions are never emailed, so turning the emails on doesn't send the whole history.
export const REPORT_DAYS = 7;
// The session's feedback is emailed 30 minutes after it ends (or as soon as its first answer comes in, if later).
export const REPORT_MINUTES_AFTER = 30;
// The form stays open for hours after that, so later answers are gathered into one updated copy once it has closed,
// and answers even later (the QR code can work any time) into another once they have stopped for half an hour.
export function reportDue(s: FeedbackSession, { ends, closes }: { ends: Date; closes: Date }, now: number) {
  const last = Math.max(0, ...s.responses.map((r) => Date.parse(r.created_at)));
  const wait = REPORT_MINUTES_AFTER * 60_000;
  if (!last || now < ends.getTime() + wait || now - last > REPORT_DAYS * 86_400_000) return false;
  if (!s.emailedAt) return true;
  return last > Date.parse(s.emailedAt) && now > closes.getTime() && now - last >= wait;
}
// The newest answer's own timestamp, so an answer arriving while the email goes out is never skipped.
export const newestAnswer = (s: FeedbackSession) => s.responses.reduce((m, r) => (r.created_at > m ? r.created_at : m), "");

export const safeFileName = (s: string) => s.replace(/[^\w .,()&-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 110);
