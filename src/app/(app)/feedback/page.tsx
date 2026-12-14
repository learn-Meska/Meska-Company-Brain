import Link from "next/link";
import { AutoSelect } from "@/components/auto-select";
import { NpsBars, NpsSplit, ScoreColumns } from "@/components/feedback-charts";
import { FeedbackEmailSwitch } from "@/components/feedback-email-switch";
import { FeedbackResults } from "@/components/feedback-results";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { seesFeedbackDashboard } from "@/lib/team-access";
import { summarize, type Response } from "@/lib/feedback";
import { applyFilter, comments, filterQuery, groupBy, programKey, readFilter, scoreCounts, sessionNps, trainerKey } from "@/lib/feedback-report";
import { loadFeedbackSessions, reportUserIds } from "@/lib/feedback-sessions";
import { fmtDate } from "@/lib/format";
import { fmtNps } from "@/lib/survey";

const COMMENTS = 12;
const day = (d: string) => fmtDate(d, { day: "numeric", month: "short", year: "numeric" });
const month = (d: string) => fmtDate(`${d.slice(0, 7)}-01`, { month: "long", year: "numeric" });

// Admins and Growth: all participant feedback (B2B and B2C) on one dashboard, per session, with Excel downloads.
export default async function FeedbackDashboardPage({ searchParams }: PageProps<"/feedback">) {
  const me = await requireUser();
  if (!seesFeedbackDashboard(me)) redirect("/");
  const kicker = me.role === "admin" ? "Admin" : "Growth";
  const f = readFilter(await searchParams);
  const [all, emailed] = await Promise.all([loadFeedbackSessions(), reportUserIds()]);
  if (!all)
    return (
      <div className="space-y-5">
        <PageHeader kicker={kicker} title="Feedback" />
        <p className="rounded-xl bg-bad-bg px-4 py-3 text-sm text-bad">The feedback couldn&apos;t load. Please refresh and try again.</p>
      </div>
    );

  const rows = applyFilter(all, f);
  const responses = rows.flatMap((s) => s.responses) as unknown as Response[];
  const sum = summarize(responses);
  const trainers = new Map(all.map((s) => [trainerKey(s), s.trainerName ?? "No trainer"]));
  const programs = [...new Set(all.map(programKey))].sort((a, b) => a.localeCompare(b));
  const byTrainer = groupBy(rows, trainerKey, (s) => s.trainerName ?? "No trainer").sort((a, b) => (b.nps ?? -101) - (a.nps ?? -101));
  const byMonth = groupBy(rows, (s) => s.date.slice(0, 7), (s) => month(s.date)).sort((a, b) => b.key.localeCompare(a.key));
  const notes = comments(rows);
  const filtered = Object.values(f).some(Boolean);

  const tile = (label: string, value: string | number, hot = false) => (
    <div className={`rounded-xl p-4 ${hot ? "stat-hot text-white" : "border border-ice2 bg-ice"}`}>
      <div className={`text-3xl font-bold tabular-nums ${hot ? "" : "text-royal-deep"}`}>{value}</div>
      <div className={`text-[10.5px] font-medium uppercase tracking-wider ${hot ? "text-[#93C5FD]" : "text-[#3B82F6]"}`}>{label}</div>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        kicker={kicker}
        title="Feedback"
        lead="Everything participants sent through the QR codes, B2B and B2C."
        actions={rows.length > 0 && <a href={`/feedback/download${filterQuery(f)}`} className="btn">{filtered ? "Download these sessions" : "Download all (Excel)"}</a>}
      />
      {me.role === "admin" && <FeedbackEmailSwitch initial={emailed.includes(me.id)} email={me.email} />}

      <form className="flex flex-wrap items-end gap-2" action="/feedback">
        <AutoSelect name="type" defaultValue={f.type} className="input w-36 py-1.5" aria-label="Type">
          <option value="">B2B and B2C</option>
          <option value="b2b">B2B</option>
          <option value="b2c">B2C</option>
        </AutoSelect>
        <AutoSelect name="trainer" defaultValue={f.trainer} className="input w-44 py-1.5" aria-label="Trainer">
          <option value="">All trainers</option>
          {[...trainers.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </AutoSelect>
        <AutoSelect name="program" defaultValue={f.program} className="input w-56 py-1.5" aria-label="Training">
          <option value="">All trainings</option>
          {programs.map((p) => <option key={p} value={p}>{p}</option>)}
        </AutoSelect>
        <label className="text-xs text-muted">From <input type="date" name="from" defaultValue={f.from} className="input w-40 py-1.5" /></label>
        <label className="text-xs text-muted">To <input type="date" name="to" defaultValue={f.to} className="input w-40 py-1.5" /></label>
        <button className="btn-quiet btn-sm">Apply dates</button>
        {filtered && <Link href="/feedback" className="pb-1.5 text-sm text-blue hover:underline">Clear filters</Link>}
      </form>

      {rows.length === 0 ? (
        <section className="card py-12 text-center text-sm text-muted">{filtered ? "No feedback matches these filters." : "No feedback yet. It appears here as soon as participants scan a QR code and send it."}</section>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tile("NPS (−100 to 100)", fmtNps(sum.nps), true)}
            {tile("Responses", sum.count)}
            {tile("Sessions with feedback", rows.length)}
            {tile("Responses per session", (sum.count / rows.length).toFixed(1).replace(/\.0$/, ""))}
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="ds-card p-5">
              <h2 className="mb-4 text-sm font-semibold text-ds-heading">Who would recommend us</h2>
              <NpsSplit {...sum} />
            </section>
            <section className="ds-card p-5">
              <h2 className="mb-2 text-sm font-semibold text-ds-heading">Scores given, 0 to 10</h2>
              <ScoreColumns counts={scoreCounts(rows)} />
            </section>
            <section className="ds-card p-5">
              <h2 className="mb-3 text-sm font-semibold text-ds-heading">By trainer</h2>
              <NpsBars groups={byTrainer} head="Trainer" />
            </section>
            <section className="ds-card p-5">
              <h2 className="mb-3 text-sm font-semibold text-ds-heading">By month</h2>
              <NpsBars groups={byMonth} head="Month" />
            </section>
          </div>
          <section>
            <h2 className="h2 mb-3">Sessions</h2>
            <div className="card overflow-x-auto p-0">
              <table className="table">
                <thead><tr><th>Date</th><th>Type</th><th>Training</th><th>Session</th><th>Trainer</th><th className="text-right">Responses</th><th className="text-right">NPS</th><th /></tr></thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={`${s.kind}:${s.id}`}>
                      <td className="whitespace-nowrap">{day(s.date)}</td>
                      <td><span className="chip">{s.kind === "b2b" ? "B2B" : "B2C"}</span></td>
                      <td><Link href={`/feedback/${s.kind}/${s.id}`} className="font-medium text-blue hover:underline">{programKey(s)}</Link></td>
                      <td>{s.label}</td>
                      <td>{s.trainerName ?? "—"}</td>
                      <td className="text-right tabular-nums">{s.responses.length}</td>
                      <td className="text-right font-semibold tabular-nums">{fmtNps(sessionNps(s))}</td>
                      <td className="whitespace-nowrap text-right"><a href={`/feedback/${s.kind}/${s.id}/download`} className="text-sm text-blue hover:underline">Download</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section>
            <h2 className="h2 mb-3">What participants answered</h2>
            <FeedbackResults showNps={false} fb={{ ...sum, questions: sum.questions.filter((q) => q.type !== "text") }} />
          </section>
          {notes.length > 0 && (
            <section>
              <h2 className="h2 mb-3">Latest comments</h2>
              <ul className="grid gap-3 lg:grid-cols-2">
                {notes.slice(0, COMMENTS).map((c) => (
                  <li key={c.key} className="ds-card p-4">
                    <p className="text-xs text-ds-text">{c.question}</p>
                    <p dir="auto" className="mt-1 whitespace-pre-wrap text-sm text-ds-heading">{c.text}</p>
                    <p className="mt-2 text-xs text-ds-text">
                      Score {c.recommend ?? "—"} · <Link href={`/feedback/${c.session.kind}/${c.session.id}`} className="text-blue hover:underline">{programKey(c.session)}, {c.session.label}</Link> · {c.session.trainerName ?? "No trainer"}
                    </p>
                  </li>
                ))}
              </ul>
              {notes.length > COMMENTS && <p className="mt-2 text-xs text-muted">Showing the latest {COMMENTS} of {notes.length}. The rest are on each session&apos;s page and in the download.</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}
