import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoSelect } from "@/components/auto-select";
import { CollectionFollowUp } from "@/components/collection-followup";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { MAX_MESSAGE, rowKey, rowKeys } from "@/lib/collection-followup";
import { seesCollections } from "@/lib/collections-access";
import { collectedPayments, daysText, egp, FINANCE_SHEET, monthsText, NEXT_STEP, openPayments, staleSheet, STATUS_TEXT, statusByMonth, sum, type PayStatus, type Snapshot } from "@/lib/finance-status";
import { fmtDate, fmtDateTime, todayISO } from "@/lib/format";
import { getSetting } from "@/lib/scoring";
import { db, fetchAll } from "@/lib/supabase";
import { trainingBatches } from "@/lib/training-batches";

const TONE: Record<PayStatus, string> = { collected: "bg-good-bg text-good", partial: "bg-warn-bg text-warn", so_issued: "bg-ice2 text-royal", no_so: "bg-bad-bg text-bad", blank: "bg-surface2 text-muted" };
const STATUSES: PayStatus[] = ["no_so", "so_issued", "partial", "blank", "collected"];

// Amr only (seesCollections): finished trainings whose money isn't fully collected, then the paid ones, from the finance sheet (look-only).
export default async function CollectionsPage({ searchParams }: PageProps<"/collections">) {
  const me = await requireUser();
  if (!(await seesCollections(me))) redirect("/");
  const params = await searchParams;
  const snap = await getSetting<Snapshot | null>("finance_snapshot", null);
  if (!snap)
    return (
      <div className="space-y-5">
        <PageHeader kicker="Admin" title="Collections" />
        <p className="card py-12 text-center text-sm text-muted">The finance sheet hasn&apos;t been read yet.</p>
      </div>
    );
  // oldest first, so the latest email per training stays in the map
  const [{ data: emails, error }, batches] = await Promise.all([fetchAll<{ created_at: string; details: { key: string; to_name: string } }>((f, t) => db().from("audit_log").select("created_at, details").eq("action", "collection_followup_sent").order("created_at").range(f, t)), trainingBatches()]);
  if (error) console.error("[collections]", error);
  const sent = new Map(emails.map((e) => [e.details.key, { at: e.created_at, name: e.details.to_name }]));
  const open = openPayments(snap.rows, todayISO(), batches);
  const paid = collectedPayments(snap.rows, todayISO(), batches);
  const all = [...open, ...paid];
  const growth = [...new Set(all.map((r) => r.growth).filter(Boolean))].sort();
  const status = params.status === "open" ? "open" : (STATUSES.find((s) => s === params.status) ?? "");
  const who = growth.find((g) => g === params.growth) ?? "";
  const rows = all.filter((r) => (!status || (status === "open" ? r.status !== "collected" : r.status === status)) && (!who || r.growth === who));
  const tile = (label: string, list: { total: number }[], hot = false, wide = hot) => (
    <div className={`rounded-xl p-4 ${wide ? "col-span-2" : ""} ${hot ? "stat-hot text-white" : "border border-ice2 bg-ice"}`}>
      <div className={`whitespace-nowrap text-lg font-bold tabular-nums sm:text-xl 2xl:text-2xl ${hot ? "" : "text-royal-deep"}`}>{egp(sum(list))}</div>
      <div className={`text-[10.5px] font-medium uppercase tracking-wider ${hot ? "text-[#93C5FD]" : "text-[#3B82F6]"}`}>{label} · {list.length}</div>
    </div>
  );
  return (
    <div className="space-y-5">
      <PageHeader kicker="Admin" title="Collections" lead="Trainings still to be collected, longest waiting first, then the fully collected ones. Finance changes the status in the finance sheet." actions={<a href={FINANCE_SHEET} target="_blank" rel="noopener noreferrer" className="btn">Open the finance sheet</a>} />
      {staleSheet(snap.synced_at, new Date().getTime()) && <p className="rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn" role="alert">The finance sheet was last read on {fmtDateTime(snap.synced_at)}, so this list may be out of date.</p>}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {tile("Not fully collected", open, true)}
        {tile("Fully collected since August 2026", paid, false, true)}
        {tile("SO not created", all.filter((r) => r.status === "no_so"))}
        {tile("SO issued", all.filter((r) => r.status === "so_issued"))}
        {tile("Partially collected", all.filter((r) => r.status === "partial"))}
        {tile("No status in the sheet", all.filter((r) => r.status === "blank"))}
      </div>
      <form className="flex flex-wrap items-center gap-2" action="/collections">
        <AutoSelect name="status" defaultValue={status} className="input w-52 py-1.5" aria-label="Status">
          <option value="">Every status</option>
          <option value="open">Not fully collected</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_TEXT[s]}</option>)}
        </AutoSelect>
        <AutoSelect name="growth" defaultValue={who} className="input w-52 py-1.5" aria-label="Growth member">
          <option value="">Every Growth member</option>
          {growth.map((g) => <option key={g} value={g}>{g}</option>)}
        </AutoSelect>
        <noscript><button className="btn-ghost btn-sm">Show</button></noscript>
        {(status || who) && <Link href="/collections" className="text-sm text-blue hover:underline">Show all</Link>}
      </form>
      {rows.length === 0 ? (
        <p className="card py-12 text-center text-sm text-muted">{all.length ? "Nothing matches these filters." : "No trainings to show yet."}</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>Training</th><th>Ended</th><th className="text-right!">Value</th><th>Status</th><th>Follow up</th><th>Growth member</th><th>Finance notes</th></tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const last = rowKeys(r).flatMap((k) => sent.get(k) ?? []).sort((a, b) => a.at.localeCompare(b.at)).pop();
                return (
                  <tr key={i}>
                    <td className="min-w-48 font-medium" dir="auto">{r.corporate}<div className="text-xs font-normal text-muted" dir="ltr">{monthsText(r)} · {daysText(r)}</div></td>
                    <td className="whitespace-nowrap">{fmtDate(r.due, { day: "numeric", month: "short" })}{r.late <= 0 ? <div className="text-xs text-muted">Not finished yet</div> : r.status !== "collected" && <div className="text-xs text-muted">{r.late} {r.late === 1 ? "day" : "days"} ago</div>}</td>
                    <td className="whitespace-nowrap text-right tabular-nums">{egp(r.total)}</td>
                    <td className="min-w-40"><span className={`badge whitespace-nowrap ${TONE[r.status]}`}>{STATUS_TEXT[r.status]}</span>{r.status !== "collected" && <div className="mt-1 text-xs text-muted">{NEXT_STEP[r.status]}{r.pendingBy && ` · Pending by ${r.pendingBy}`}</div>}{statusByMonth(r).map((t) => <div key={t} className="text-xs text-muted">{t}</div>)}</td>
                    <td>{r.status === "collected" ? <span className="text-muted">—</span> : <CollectionFollowUp id={rowKey(r)} status={r.status} training={r.corporate} month={monthsText(r)} last={last?.at ?? ""} lastText={last ? `Sent to ${last.name}, ${fmtDateTime(last.at)}` : ""} max={MAX_MESSAGE} />}</td>
                    <td>{r.growth || "—"}</td>
                    <td className="min-w-40 text-xs text-muted" dir="auto">{r.note || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted">Finance sheet read on {fmtDateTime(snap.synced_at)}. Values are the training&apos;s full price: the sheet doesn&apos;t say how much of a partial payment came in. A training over several months is one row with the total of all of them, and shows from the first month that ends. One with no end date in the sheet counts from the end of its month. June and July 2026 aren&apos;t here because their tabs have no payment status.</p>
    </div>
  );
}
