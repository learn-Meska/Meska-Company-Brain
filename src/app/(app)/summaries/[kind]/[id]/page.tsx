import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { can, requireUser } from "@/lib/auth";
import { comments, sessionNps } from "@/lib/feedback-report";
import { loadFeedbackSession } from "@/lib/feedback-sessions";
import { fmtDate, isUuid } from "@/lib/format";
import { average } from "@/lib/management";
import { readSummary } from "@/lib/session-summary";
import { db } from "@/lib/supabase";
import { fmtNps } from "@/lib/survey";
import { seesTranscripts } from "@/lib/team-access";

// One session after it's over: what was covered and asked, from its transcript. Training Excellence, Operations and
// admins (te.dashboard) also see what to improve and the participants' feedback; "View transcripts" alone doesn't.
export default async function SessionSummaryPage({ params }: PageProps<"/summaries/[kind]/[id]">) {
  const me = await requireUser();
  if (!seesTranscripts(me)) redirect("/");
  const { kind, id } = await params;
  if ((kind !== "b2b" && kind !== "b2c") || !isUuid(id)) notFound();
  const team = can(me, "te.dashboard");
  const [{ data: row }, session, fb] = await Promise.all([
    db().from("session_summaries").select("summary, created_at").eq("kind", kind).eq("session_id", id).maybeSingle(),
    kind === "b2b"
      ? db().from("bookings").select("program_name, day_number, date, trainers(full_name), deals(company_name)").eq("id", id).maybeSingle()
      : db().from("b2c_sessions").select("program, cohort, session, date, trainer_name").eq("id", id).maybeSingle(),
    team ? loadFeedbackSession(kind, id) : null,
  ]);
  const summary = readSummary(row?.summary);
  if (!summary || !session.data) notFound();
  const s = session.data as unknown as { program_name?: string; day_number?: number; date: string; trainers?: { full_name: string } | null; deals?: { company_name: string | null } | null; program?: string; cohort?: string; session?: string; trainer_name?: string | null };
  const title = kind === "b2b" ? `${s.program_name} — Day ${s.day_number}` : `${s.program} ${s.cohort} — ${s.session}`;
  const trainer = kind === "b2b" ? s.trainers?.full_name : s.trainer_name;
  const scores = (fb?.responses ?? []).flatMap((r) => (r.recommend == null ? [] : [r.recommend]));
  const said = fb ? comments([fb]).slice(0, 8) : [];
  const block = (head: string, lines: string[], empty: string) => (
    <section className="card">
      <h2 className="mb-3 text-sm font-semibold text-ink">{head}</h2>
      {lines.length ? <ul className="list-disc space-y-2 ps-5 text-sm leading-7" dir="rtl">{lines.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-sm text-muted">{empty}</p>}
    </section>
  );
  return (
    <div className="space-y-5">
      <Link href={`/transcripts?month=${s.date.slice(0, 7)}`} className="text-sm text-blue hover:underline">← Transcripts</Link>
      <PageHeader kicker="Session summary" title={title} lead={<>{s.deals?.company_name ? `${s.deals.company_name} · ` : ""}{fmtDate(s.date)} · {trainer ?? "No trainer"}</>} actions={team && <Link href={kind === "b2b" ? `/bookings/${id}` : `/b2c/${id}`} className="btn">Open the training</Link>} />
      {block("What was covered", summary.covered, "")}
      {block("What participants asked", summary.questions, "No clear questions in the recording.")}
      {team && block("What to improve", summary.improve, "Nothing to improve came up in the recording or the feedback.")}
      {team && (
        <section className="card">
          <h2 className="mb-3 text-sm font-semibold text-ink">Participants&apos; feedback</h2>
          {scores.length === 0 ? <p className="text-sm text-muted">No feedback yet.</p> : (
            <p className="text-sm">Average <b>{average(scores)!.toFixed(1)}</b> out of 10 · NPS <b>{fmtNps(sessionNps(fb!))}</b> · {scores.length} {scores.length === 1 ? "answer" : "answers"}</p>
          )}
          {said.length > 0 && <ul className="mt-3 space-y-2">{said.map((c) => <li key={c.key} dir="auto" className="rounded-lg bg-surface2 px-3 py-2 text-sm">{c.text}{c.recommend != null && <span className="ms-2 text-xs text-muted">{c.recommend}/10</span>}</li>)}</ul>}
        </section>
      )}
      <p className="text-xs text-muted">Written automatically from the session&apos;s transcript{team ? " and feedback" : ""}. Check the transcript or the recording before acting on a detail.</p>
    </div>
  );
}
