import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { sendEmail, siteUrl } from "@/lib/email";
import { todayISO } from "@/lib/format";
import { getSetting } from "@/lib/scoring";
import { db } from "@/lib/supabase";
import { cleanNotes, REPORT_RECIPIENTS, transcriptsReport, type TranscribedDay } from "@/lib/transcripts-report";

type Entry = { booking_id: string | null; details: { session?: string; parts?: number; minutes?: number; replaced_earlier?: number } | null; created_at: string };
type Session = { id: string; program: string; cohort: string; session: string; day_number: number; date: string; trainer_name: string | null };
type Day = { id: string; program_name: string; day_number: number; date: string; deal_id: string | null; trainers: { full_name: string } | null; deals: { company_name: string | null } | null };

// Called by the daily transcripts job (5 PM, on a Meska Mac) after it uploads the PDFs:
// emails the report of the training days transcribed in the last 20 hours, or that there was nothing new.
// Body (optional): {"notes": {"<booking or B2C session id>": "one-line English summary"}}. Add ?dry=1 to get the email without sending it.
export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body: unknown = await request.json().catch(() => ({}));

  const since = new Date(Date.now() - 20 * 3_600_000).toISOString();
  const { data: log, error } = await db().from("audit_log").select("booking_id, details, created_at").eq("action", "transcript_uploaded").gte("created_at", since).order("created_at");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // the latest upload per training day or B2C session (details.session; those have no booking)
  const latest = new Map<string, Entry>();
  for (const e of (log ?? []) as Entry[]) {
    const id = e.booking_id ?? e.details?.session;
    if (id) latest.set(id, e);
  }

  const ids = [...latest.keys()];
  const { data: rows, error: e2 } = ids.length
    ? await db().from("bookings").select("id, program_name, day_number, date, deal_id, trainers(full_name), deals(company_name)").in("id", ids)
    : { data: [], error: null };
  const { data: b2cRows, error: e3 } = ids.length
    ? await db().from("b2c_sessions").select("id, program, cohort, session, day_number, date, trainer_name").in("id", ids)
    : { data: [], error: null };
  if (e3) return NextResponse.json({ error: e3.message }, { status: 500 });
  if (e2) return NextResponse.json({ error: e2.message }, { status: 500 });
  const notes = cleanNotes((body as { notes?: unknown } | null)?.notes, ids);
  const upload = (id: string) => {
    const d = latest.get(id)!.details ?? {};
    return { id, parts: d.parts ?? 1, minutes: d.minutes ?? null, replaced: (d.replaced_earlier ?? 0) > 0, note: notes[id] };
  };
  const days: TranscribedDay[] = [
    ...((rows ?? []) as unknown as Day[]).map((b) => ({
      ...upload(b.id),
      client: b.deals?.company_name || b.program_name,
      program: b.program_name,
      dayNumber: b.day_number,
      date: b.date,
      trainer: b.trainers?.full_name ?? null,
    })),
    ...((b2cRows ?? []) as Session[]).map((s) => ({
      ...upload(s.id),
      b2cSession: s.session,
      client: `${s.program} ${s.cohort}`,
      program: s.program,
      dayNumber: s.day_number,
      date: s.date,
      trainer: s.trainer_name,
    })),
  ];

  const { subject, html } = transcriptsReport(days, { today: todayISO(), site: siteUrl() });
  if (request.nextUrl.searchParams.get("dry") === "1") return NextResponse.json({ days: days.length, subject, html });

  const { emails } = await getSetting("transcripts_report", { emails: REPORT_RECIPIENTS });
  const sent: string[] = [];
  for (const to of emails) if (await sendEmail(to, subject, html)) sent.push(to);
  return NextResponse.json({ days: days.length, subject, sent });
}
