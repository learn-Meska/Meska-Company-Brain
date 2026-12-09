import { NextResponse, type NextRequest } from "next/server";
import { b2cTitle, b2cWhere } from "@/lib/b2c-confirm";
import { cronAuthorized } from "@/lib/cron";
import { retryFailedEmails, sendEmail, siteUrl } from "@/lib/email";
import { nowTimeCairo, todayISO } from "@/lib/format";
import { audit } from "@/lib/notify";
import { getSetting } from "@/lib/scoring";
import { db } from "@/lib/supabase";
import { nextWeek, SCHEDULE_CC, weeklySchedule, type ScheduleItem } from "@/lib/weekly-schedule";

type Day = {
  id: string; program_name: string; day_number: number; date: string; start_time: string; end_time: string; location: string | null; meeting_link: string | null; status: string;
  trainer_id: string | null; cofacilitator_id: string | null; shadower_ids: string[] | null; deals: { company_name: string | null } | null;
};
type Session = { id: string; program: string; cohort: string; session: string; format: string; location: string | null; meeting_link: string | null; date: string; start_time: string; end_time: string; status: string; trainer_id: string | null; trainer_name: string | null; cofacilitator_id: string | null; shadower_ids: string[] | null };
type Trainer = { id: string; full_name: string; email: string | null; user_id: string | null };

const LIVE = ["confirmed", "awaiting_trainer"];

// Thursdays at 1 PM Cairo (Supabase pg_cron calls it at 10:00 and 11:00 UTC so it lands on 1 PM in summer and
// winter time): every trainer with a session from Friday to the next Thursday gets one email listing them,
// with the CC list in settings.weekly_schedule. Sent once per week. ?dry=1 returns the emails without sending;
// ?force=1 sends outside Thursday 1 PM (still once per week).
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const dry = request.nextUrl.searchParams.get("dry") === "1";
  const force = request.nextUrl.searchParams.get("force") === "1";
  const today = todayISO();
  const isTime = new Date(`${today}T00:00:00Z`).getUTCDay() === 4 && nowTimeCairo().startsWith("13:");
  if (!dry && !force && !isTime) return NextResponse.json({ skipped: "not Thursday 1 PM in Cairo" });

  const week = nextWeek(today);
  if (!dry) {
    const { data: done } = await db().from("audit_log").select("id").eq("action", "weekly_schedule_sent").eq("details->>week", week.from).limit(1);
    if (done?.length) return NextResponse.json({ skipped: "already sent", week });
  }

  const [{ data: days, error }, { data: sessions, error: e2 }] = await Promise.all([
    db().from("bookings").select("id, program_name, day_number, date, start_time, end_time, location, meeting_link, status, trainer_id, cofacilitator_id, shadower_ids, deals(company_name)")
      .in("status", LIVE).gte("date", week.from).lte("date", week.to),
    db().from("b2c_sessions").select("id, program, cohort, session, format, location, meeting_link, date, start_time, end_time, status, trainer_id, trainer_name, cofacilitator_id, shadower_ids")
      .in("status", LIVE).gte("date", week.from).lte("date", week.to),
  ]);
  if (error || e2) return NextResponse.json({ error: (error ?? e2)!.message }, { status: 500 });

  const ids = new Set<string>();
  for (const d of (days ?? []) as unknown as Day[]) [d.trainer_id, d.cofacilitator_id, ...(d.shadower_ids ?? [])].forEach((x) => x && ids.add(x));
  for (const s of (sessions ?? []) as Session[]) [s.trainer_id, s.cofacilitator_id, ...(s.shadower_ids ?? [])].forEach((x) => x && ids.add(x));
  const { data: people } = ids.size ? await db().from("trainers").select("id, full_name, email, user_id").in("id", [...ids]) : { data: [] };
  const trainers = new Map(((people ?? []) as Trainer[]).map((t) => [t.id, t]));
  const nameOf = (id: string) => trainers.get(id)?.full_name ?? "—";

  const items = new Map<string, ScheduleItem[]>();
  const add = (id: string, i: ScheduleItem) => items.set(id, [...(items.get(id) ?? []), i]);
  for (const d of (days ?? []) as unknown as Day[]) {
    const base = { kind: "b2b" as const, date: d.date, start: d.start_time, end: d.end_time, title: `${d.program_name} — Day ${d.day_number}`, where: d.location, link: d.meeting_link, status: d.status };
    const shadowers = (d.shadower_ids ?? []).map(nameOf);
    if (d.trainer_id) {
      add(d.trainer_id, {
        ...base, role: "trainer", client: d.deals?.company_name ?? null,
        with: [...(d.cofacilitator_id ? [`Co-facilitator: ${nameOf(d.cofacilitator_id)}`] : []), ...(shadowers.length ? [`Shadower${shadowers.length > 1 ? "s" : ""}: ${shadowers.join(", ")}`] : [])],
      });
    }
    // Co-facilitators and shadowers get the date, time, place and trainer only (never the client).
    const lead = d.trainer_id ? [`Trainer: ${nameOf(d.trainer_id)}`] : [];
    if (d.cofacilitator_id) add(d.cofacilitator_id, { ...base, role: "cofacilitator", with: lead });
    for (const s of d.shadower_ids ?? []) add(s, { ...base, role: "shadower", with: lead });
  }
  for (const s of (sessions ?? []) as Session[]) {
    const base = { kind: "b2c" as const, date: s.date, start: s.start_time, end: s.end_time, title: b2cTitle(s), where: b2cWhere(s), link: s.meeting_link, status: s.status };
    const shadowers = (s.shadower_ids ?? []).map(nameOf);
    if (s.trainer_id)
      add(s.trainer_id, {
        ...base, role: "trainer",
        with: [...(s.cofacilitator_id ? [`Co-facilitator: ${nameOf(s.cofacilitator_id)}`] : []), ...(shadowers.length ? [`Shadower${shadowers.length > 1 ? "s" : ""}: ${shadowers.join(", ")}`] : [])],
      });
    const lead = s.trainer_id ? [`Trainer: ${nameOf(s.trainer_id)}`] : [];
    if (s.cofacilitator_id) add(s.cofacilitator_id, { ...base, role: "cofacilitator", with: lead });
    for (const x of s.shadower_ids ?? []) add(x, { ...base, role: "shadower", with: lead });
  }

  const { cc } = await getSetting("weekly_schedule", { cc: SCHEDULE_CC });
  const site = siteUrl();
  const emails: { trainer: string; to: string | null; subject: string; sessions: number; html?: string }[] = [];
  for (const [id, list] of items) {
    const t = trainers.get(id);
    if (!t) continue;
    const to = t.email;
    const { subject, html } = weeklySchedule(t.full_name, list, week, site);
    emails.push({ trainer: t.full_name, to, subject, sessions: list.length, ...(dry ? { html } : {}) });
    if (dry || !to) continue;
    await sendEmail(to, subject, html, [], { cc: cc.join(", ") });
    if (t.user_id) await db().from("notifications").insert({ user_id: t.user_id, title: `Your trainings next week: ${list.length} session${list.length === 1 ? "" : "s"}`, body: null, link: "/me/calendar" });
  }
  if (!dry) await audit(null, "weekly_schedule_sent", null, { week: week.from, trainers: emails.length, sessions: emails.reduce((n, e) => n + e.sessions, 0) });
  return NextResponse.json({ week, cc, trainers: emails.length, emails, ...(dry ? {} : { retried: await retryFailedEmails() }) });
}
