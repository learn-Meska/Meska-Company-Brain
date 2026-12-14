import Link from "next/link";
import { notFound } from "next/navigation";
import { FeedbackResults } from "@/components/feedback-results";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { seesFeedbackDashboard } from "@/lib/team-access";
import { summarize, type Response } from "@/lib/feedback";
import { programKey, responseTable } from "@/lib/feedback-report";
import { loadFeedbackSession } from "@/lib/feedback-sessions";
import { fmtDate, fmtTime, isUuid } from "@/lib/format";

// One session's feedback: the summary and every answer sent.
export default async function FeedbackSessionPage({ params }: PageProps<"/feedback/[kind]/[id]">) {
  if (!seesFeedbackDashboard(await requireUser())) redirect("/");
  const { kind, id } = await params;
  if (!isUuid(id) || (kind !== "b2b" && kind !== "b2c")) notFound();
  const s = await loadFeedbackSession(kind, id);
  if (!s) notFound();
  const t = responseTable(s.responses);
  return (
    <div className="space-y-5">
      <Link href="/feedback" className="text-sm text-blue hover:underline">← All feedback</Link>
      <PageHeader
        kicker={kind === "b2b" ? "B2B feedback" : "B2C feedback"}
        title={programKey(s)}
        lead={<>{s.label} · {fmtDate(s.date)}, {fmtTime(s.start_time)} – {fmtTime(s.end_time)} · {s.trainerName ?? "No trainer"} · {s.responses.length} {s.responses.length === 1 ? "response" : "responses"}</>}
        actions={<a href={`/feedback/${kind}/${id}/download`} className="btn">Download Excel</a>}
      />
      <FeedbackResults fb={summarize(s.responses as unknown as Response[])} />
      <section className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>No.</th><th>Sent</th>{t.columns.map((c, i) => <th key={i} className="min-w-40 normal-case tracking-normal">{c}</th>)}</tr></thead>
          <tbody>
            {t.rows.map((r, i) => (
              <tr key={r.id}>
                <td className="tabular-nums">{i + 1}</td>
                <td className="whitespace-nowrap text-xs text-muted">{new Date(r.at).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                {r.values.map((v, j) => <td key={j} dir="auto" className="whitespace-pre-wrap align-top">{v ?? "—"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
