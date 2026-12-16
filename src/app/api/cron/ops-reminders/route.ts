import { NextResponse, type NextRequest } from "next/server";
import { b2cTitle } from "@/lib/b2c-confirm";
import { cronAuthorized } from "@/lib/cron";
import { sendEmail, siteUrl } from "@/lib/email";
import { isAudioPath } from "@/lib/files";
import { nowTimeCairo, todayISO } from "@/lib/format";
import { audit } from "@/lib/notify";
import { audioWindow, isOpsHour, missingAudioEmail, OPS_REMINDERS, unassignedEmail, type OpsItem } from "@/lib/ops-reminders";
import { getSetting } from "@/lib/scoring";
import { db, fetchAll } from "@/lib/supabase";

type Day = { id: string; program_name: string; day_number: number; date: string; start_time: string; end_time: string; trainers: { full_name: string } | null; deals: { company_name: string | null } | null };
type Session = { id: string; program: string; cohort: string; session: string; date: string; start_time: string; end_time: string; trainer_id: string | null; trainer_name: string | null };

// Every day at 11 AM Cairo (Supabase pg_cron calls it at 08:00 and 09:00 UTC): two reminders to
// settings.ops_reminders (to Mahmoud Agamy, CC Amr Khattab): upcoming sessions with no trainer, and sessions
// from the last `audio_days` days that ended at least a day ago with no session audio. Each email is skipped
// when its list is empty. Sent once a day. ?dry=1 returns the emails without sending; ?force=1 sends outside 11 AM.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const dry = request.nextUrl.searchParams.get("dry") === "1";
  const force = request.nextUrl.searchParams.get("force") === "1";
  const today = todayISO();
  if (!dry && !force && !isOpsHour(nowTimeCairo())) return NextResponse.json({ skipped: "not 11 AM in Cairo" });
  if (!dry) {
    const { data: done } = await db().from("audit_log").select("id").eq("action", "ops_reminders_sent").eq("details->>day", today).limit(1);
    if (done?.length) return NextResponse.json({ skipped: "already sent", day: today });
  }

  const cfg = { ...OPS_REMINDERS, ...(await getSetting("ops_reminders", OPS_REMINDERS)) };
  const win = audioWindow(today, cfg.audio_days);
  const B2B = "id, program_name, day_number, date, start_time, end_time, trainers(full_name), deals(company_name)";
  const B2C = "id, program, cohort, session, date, start_time, end_time, trainer_id, trainer_name";
  const [noTrainer, noTrainerB2C, past, pastB2C] = await Promise.all([
    db().from("bookings").select(B2B).eq("status", "needs_trainer").gte("date", today).order("date").limit(500),
    db().from("b2c_sessions").select(B2C).is("trainer_id", null).neq("status", "cancelled").gte("date", today).order("date").limit(500),
    db().from("bookings").select(B2B).eq("status", "confirmed").gte("date", win.from).lte("date", win.to).limit(1000),
    db().from("b2c_sessions").select(B2C).neq("status", "cancelled").gte("date", win.from).lte("date", win.to).limit(1000),
  ]);
  const failed = [noTrainer, noTrainerB2C, past, pastB2C].find((r) => r.error);
  if (failed) return NextResponse.json({ error: failed.error!.message }, { status: 500 });

  const pastDays = (past.data ?? []) as unknown as Day[];
  const pastSessions = (pastB2C.data ?? []) as Session[];
  const [b2bFiles, b2cFiles] = await Promise.all([
    pastDays.length ? fetchAll<{ booking_id: string; file_path: string }>((f, t) => db().from("booking_materials").select("booking_id, file_path").eq("kind", "brief").in("booking_id", pastDays.map((d) => d.id)).order("id").range(f, t)) : { data: [], error: null },
    pastSessions.length ? fetchAll<{ b2c_session_id: string }>((f, t) => db().from("b2c_materials").select("b2c_session_id").eq("kind", "audio").in("b2c_session_id", pastSessions.map((s) => s.id)).order("id").range(f, t)) : { data: [], error: null },
  ]);
  if (b2bFiles.error || b2cFiles.error) return NextResponse.json({ error: "couldn't read session files" }, { status: 500 });
  const hasAudio = new Set([...b2bFiles.data.filter((f) => isAudioPath(f.file_path)).map((f) => f.booking_id), ...b2cFiles.data.map((f) => f.b2c_session_id)]);

  const b2b = (d: Day): OpsItem => ({ kind: "b2b", id: d.id, date: d.date, start: d.start_time, end: d.end_time, title: `${d.program_name} — Day ${d.day_number}`, client: d.deals?.company_name ?? null, trainer: d.trainers?.full_name ?? null });
  const b2c = (s: Session): OpsItem => ({ kind: "b2c", id: s.id, date: s.date, start: s.start_time, end: s.end_time, title: b2cTitle(s), client: null, trainer: s.trainer_name });
  const unassigned = [...((noTrainer.data ?? []) as unknown as Day[]).map(b2b), ...((noTrainerB2C.data ?? []) as Session[]).map(b2c)];
  const noAudio = [...pastDays.filter((d) => !hasAudio.has(d.id)).map(b2b), ...pastSessions.filter((s) => !hasAudio.has(s.id)).map(b2c)];

  const site = siteUrl();
  const emails = [
    ...(unassigned.length ? [{ kind: "no_trainer", count: unassigned.length, ...unassignedEmail(unassigned, site) }] : []),
    ...(noAudio.length ? [{ kind: "no_audio", count: noAudio.length, ...missingAudioEmail(noAudio, site, cfg.audio_days) }] : []),
  ];
  if (!dry) {
    for (const e of emails) await sendEmail(cfg.to.join(", "), e.subject, e.html, [], { cc: cfg.cc.join(", ") });
    await audit(null, "ops_reminders_sent", null, { day: today, no_trainer: unassigned.length, no_audio: noAudio.length });
  }
  return NextResponse.json({ day: today, to: cfg.to, cc: cfg.cc, noTrainer: unassigned.length, noAudio: noAudio.length, emails: emails.map((e) => ({ kind: e.kind, count: e.count, subject: e.subject, ...(dry ? { html: e.html } : {}) })) });
}
