import "server-only";
import { esc } from "./email";
import { fmtDate, fmtTime, todayISO } from "./format";
import { notify, userById } from "./notify";
import { db } from "./supabase";

// B2C sessions: emails each trainer with sessions waiting for their confirmation (one email listing them all).
// Runs after an upload and daily, so a session assigned any other way is also asked. Each session is asked once.

export type B2CSessionRow = {
  id: string;
  program: string;
  cohort: string;
  format: string;
  session: string;
  date: string;
  start_time: string;
  end_time: string;
  location: string | null;
  trainer_id: string | null;
  status: string;
};
export const B2C_SESSION_SELECT = "id, program, cohort, format, session, date, start_time, end_time, location, trainer_id, status";

export const b2cWhen = (s: Pick<B2CSessionRow, "date" | "start_time" | "end_time">) =>
  `${fmtDate(s.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, ${fmtTime(s.start_time)} – ${fmtTime(s.end_time)}`;
export const b2cTitle = (s: Pick<B2CSessionRow, "program" | "cohort" | "session">) => `${s.program} ${s.cohort} — ${s.session}`;
export const b2cWhere = (s: Pick<B2CSessionRow, "format" | "location">) => (s.format === "online" ? "Online" : s.location || "Offline");

export async function askB2CTrainers(today = todayISO()) {
  const { data } = await db()
    .from("b2c_sessions")
    .select(B2C_SESSION_SELECT)
    .eq("status", "awaiting_trainer")
    .not("trainer_id", "is", null)
    .is("trainer_asked_at", null)
    .gte("date", today)
    .order("date")
    .limit(500);
  const byTrainer = new Map<string, B2CSessionRow[]>();
  for (const s of (data ?? []) as B2CSessionRow[]) byTrainer.set(s.trainer_id!, [...(byTrainer.get(s.trainer_id!) ?? []), s]);
  let asked = 0;
  for (const [trainerId, sessions] of byTrainer) {
    // claim first so an overlapping run can't ask twice
    const { data: claimed } = await db()
      .from("b2c_sessions")
      .update({ trainer_asked_at: new Date().toISOString() })
      .in("id", sessions.map((s) => s.id))
      .eq("status", "awaiting_trainer")
      .eq("trainer_id", trainerId)
      .is("trainer_asked_at", null)
      .select("id");
    const ids = new Set(((claimed ?? []) as { id: string }[]).map((c) => c.id));
    const mine = sessions.filter((s) => ids.has(s.id));
    if (!mine.length) continue;
    const { data: t } = await db().from("trainers").select("full_name, email, user_id").eq("id", trainerId).maybeSingle();
    const trainer = t as { full_name: string; email: string | null; user_id: string | null } | null;
    const to = trainer?.user_id ? await userById(trainer.user_id) : trainer?.email ? { id: "", email: trainer.email, full_name: trainer.full_name } : null;
    if (!to) continue;
    const n = mine.length;
    await notify([to], {
      title: `${n} B2C session${n === 1 ? "" : "s"} to confirm`,
      body: mine.map((s) => `${b2cTitle(s)} · ${fmtDate(s.date, { day: "numeric", month: "short" })}`).join(" · "),
      link: "/me/b2c",
      email: {
        subject: `Action needed: confirm ${n === 1 ? `your session — ${b2cTitle(mine[0])} on ${fmtDate(mine[0].date, { weekday: "long", day: "numeric", month: "long" })}` : `${n} new B2C sessions`}`,
        heading: n === 1 ? "You have a new session to confirm" : `You have ${n} new sessions to confirm`,
        intro: `You have been assigned to deliver the session${n === 1 ? "" : "s"} below. Please review ${n === 1 ? "it" : "them"} and <b>confirm</b>, or tell us if you can't take ${n === 1 ? "it" : "one"}.`,
        rows: mine.map((s) => [s.session, `${esc(`${s.program} ${s.cohort}`)}<br>${esc(b2cWhen(s))} · ${esc(b2cWhere(s))}`] as [string, string]),
        next: ["Open your sessions and press <b>I confirm</b>, or decline with a short reason if you can't deliver one.", "Once you confirm, the team is notified."],
        button: n === 1 ? "Confirm the session" : "Confirm the sessions",
      },
    });
    asked += n;
  }
  return asked;
}
