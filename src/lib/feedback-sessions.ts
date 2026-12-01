import "server-only";
import { db, fetchAll } from "./supabase";
import { getSetting } from "./scoring";
import type { FeedbackKind, FeedbackSession, SessionResponse } from "./feedback-report";

type B2B = SessionResponse & {
  booking_id: string;
  bookings: { id: string; program_name: string; day_number: number; date: string; start_time: string; end_time: string; trainer_id: string | null; feedback_emailed_at: string | null; trainers: { full_name: string } | null; deals: { company_name: string } | null } | null;
};
type B2C = SessionResponse & {
  b2c_session_id: string;
  b2c_sessions: { id: string; program: string; cohort: string; session: string; date: string; start_time: string; end_time: string; trainer_id: string | null; trainer_name: string | null; feedback_emailed_at: string | null } | null;
};

const B2B_SELECT = "*, bookings(id, program_name, day_number, date, start_time, end_time, trainer_id, feedback_emailed_at, trainers(full_name), deals(company_name))";
const B2C_SELECT = "*, b2c_sessions(id, program, cohort, session, date, start_time, end_time, trainer_id, trainer_name, feedback_emailed_at)";

// Every session that has feedback, newest first. Null when the database couldn't be read.
export async function loadFeedbackSessions(only?: { kind: FeedbackKind; id: string }): Promise<FeedbackSession[] | null> {
  const [b2b, b2c] = await Promise.all([
    only?.kind === "b2c"
      ? { data: [] as B2B[], error: null }
      : fetchAll<B2B>((from, to) => {
          const q = db().from("feedback_responses").select(B2B_SELECT);
          return (only ? q.eq("booking_id", only.id) : q).order("id").range(from, to);
        }),
    only?.kind === "b2b"
      ? { data: [] as B2C[], error: null }
      : fetchAll<B2C>((from, to) => {
          const q = db().from("b2c_feedback_responses").select(B2C_SELECT);
          return (only ? q.eq("b2c_session_id", only.id) : q).order("id").range(from, to);
        }),
  ]);
  if (b2b.error || b2c.error) {
    console.error("[feedback]", b2b.error ?? b2c.error);
    return null;
  }
  const out = new Map<string, FeedbackSession>();
  const add = (key: string, make: () => Omit<FeedbackSession, "responses">, r: SessionResponse) => {
    const s = out.get(key) ?? { ...make(), responses: [] };
    s.responses.push(r);
    out.set(key, s);
  };
  for (const { bookings: b, ...r } of b2b.data) {
    if (!b) continue;
    add(`b2b:${b.id}`, () => ({ kind: "b2b", id: b.id, client: b.deals?.company_name ?? null, program: b.program_name, label: `Day ${b.day_number}`, trainerId: b.trainer_id, trainerName: b.trainers?.full_name ?? null, date: b.date, start_time: b.start_time, end_time: b.end_time, emailedAt: b.feedback_emailed_at }), r);
  }
  for (const { b2c_sessions: s, ...r } of b2c.data) {
    if (!s) continue;
    add(`b2c:${s.id}`, () => ({ kind: "b2c", id: s.id, client: null, program: `${s.program} ${s.cohort}`, label: s.session, trainerId: s.trainer_id, trainerName: s.trainer_name, date: s.date, start_time: s.start_time, end_time: s.end_time, emailedAt: s.feedback_emailed_at }), r);
  }
  return [...out.values()].sort((a, b) => b.date.localeCompare(a.date) || b.start_time.localeCompare(a.start_time));
}

export async function loadFeedbackSession(kind: FeedbackKind, id: string) {
  return (await loadFeedbackSessions({ kind, id }))?.[0] ?? null;
}

// The admins who get every session's feedback by email (settings "feedback_report" = {"user_ids": [...]}).
export async function reportUserIds(): Promise<string[]> {
  const v = await getSetting<{ user_ids?: unknown }>("feedback_report", { user_ids: [] });
  return Array.isArray(v?.user_ids) ? v.user_ids.filter((x): x is string => typeof x === "string") : [];
}
