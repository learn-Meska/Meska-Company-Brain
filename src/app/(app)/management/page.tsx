import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoSelect } from "@/components/auto-select";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { seesCollections } from "@/lib/collections-access";
import { egp, monthName, sum, type Snapshot } from "@/lib/finance-status";
import { fmtDateTime, isMonth, todayISO } from "@/lib/format";
import { monthNumbers, previousMonth, revenueBy, supportDays, trainerLoad, type Load, type Score, type WorkDay } from "@/lib/management";
import { getSetting } from "@/lib/scoring";
import { fmtNps } from "@/lib/survey";
import { db, fetchAll } from "@/lib/supabase";

type Support = { cofacilitator_id: string | null; shadower_ids: string[] | null; backup_ids: string[] | null };
type B2B = { id: string; program_name: string; date: string; start_time: string; end_time: string; status: string; trainer_id: string | null; trainers: { full_name: string } | null } & Support;
type B2C = { id: string; program: string; session: string | null; date: string; start_time: string; end_time: string; status: string; trainer_id: string | null; trainer_name: string | null } & Support;

const one = (n: number | null) => (n == null ? "—" : n.toFixed(1));
const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1000)}K`);
const shortMonth = (m: string) => `${monthName(m).slice(0, 3)} ${m.slice(0, 4)}`;

// Company admins: one month's trainings, revenue, feedback and trainer load, next to the month before.
export default async function ManagementPage({ searchParams }: PageProps<"/management">) {
  const me = await requireUser();
  if (me.role !== "admin") redirect("/");
  const collections = await seesCollections(me);
  const params = await searchParams;
  const today = todayISO();
  const [snap, b2b, b2c, fb, fb2, people] = await Promise.all([
    getSetting<Snapshot | null>("finance_snapshot", null),
    fetchAll<B2B>((f, t) => db().from("bookings").select("id, program_name, date, start_time, end_time, status, trainer_id, cofacilitator_id, shadower_ids, backup_ids, trainers(full_name)").order("id").range(f, t)),
    fetchAll<B2C>((f, t) => db().from("b2c_sessions").select("id, program, session, date, start_time, end_time, status, trainer_id, trainer_name, cofacilitator_id, shadower_ids, backup_ids").order("id").range(f, t)),
    fetchAll<{ booking_id: string; recommend: number | null }>((f, t) => db().from("feedback_responses").select("booking_id, recommend").order("id").range(f, t)),
    fetchAll<{ b2c_session_id: string; recommend: number | null }>((f, t) => db().from("b2c_feedback_responses").select("b2c_session_id, recommend").order("id").range(f, t)),
    fetchAll<{ id: string; full_name: string }>((f, t) => db().from("trainers").select("id, full_name").order("id").range(f, t)),
  ]);
  const failed = [b2b, b2c, fb, fb2, people].find((r) => r.error);
  if (failed) {
    console.error("[management]", failed.error);
    return (
      <div className="space-y-5">
        <PageHeader kicker="Admin" title="Management" />
        <p className="rounded-xl bg-bad-bg px-4 py-3 text-sm text-bad">The numbers couldn&apos;t load. Please refresh and try again.</p>
      </div>
    );
  }
  const beside = (x: Support) => ({ cofacilitators: x.cofacilitator_id ? [x.cofacilitator_id] : [], shadowers: x.shadower_ids ?? [], backups: x.backup_ids ?? [] });
  const days: WorkDay[] = [
    ...b2b.data.map((b) => ({ kind: "b2b" as const, id: b.id, name: b.program_name, date: b.date, start: b.start_time, end: b.end_time, status: b.status, trainerId: b.trainer_id, trainerName: b.trainers?.full_name ?? null, ...beside(b) })),
    ...b2c.data.map((s) => ({ kind: "b2c" as const, id: s.id, name: s.program, title: s.session, date: s.date, start: s.start_time, end: s.end_time, status: s.status, trainerId: s.trainer_id, trainerName: s.trainer_name, ...beside(s) })),
  ];
  const scores: Score[] = [...fb.data.map((r) => ({ kind: "b2b" as const, sessionId: r.booking_id, recommend: r.recommend })), ...fb2.data.map((r) => ({ kind: "b2c" as const, sessionId: r.b2c_session_id, recommend: r.recommend }))];
  const sheet = snap?.rows ?? [];
  const current = today.slice(0, 7);
  const months = [...new Set([...sheet.map((r) => r.month), ...days.map((d) => d.date.slice(0, 7)), current])].sort().reverse();
  const month = isMonth(params.month) && months.includes(params.month) ? params.month : current;
  const before = previousMonth(month);
  const now = monthNumbers(month, today, days, scores, sheet);
  const prev = monthNumbers(before, today, days, scores, sheet);
  const names = new Map(people.data.map((t) => [t.id, t.full_name]));
  const helpers = (role: "cofacilitators" | "shadowers" | "backups") => trainerLoad(month, supportDays(days, role, names), scores);
  const rows = sheet.filter((r) => r.month === month);
  const bars = [...new Set(sheet.map((r) => r.month))].sort().map((m) => ({ month: m, total: sum(sheet.filter((r) => r.month === m)) }));
  const topBar = Math.max(1, ...bars.map((b) => b.total));

  const tile = (label: string, value: string, was: string, note?: string, hot = false) => (
    <div className={`rounded-xl p-4 ${hot ? "stat-hot text-white" : "border border-ice2 bg-ice"}`}>
      <div className={`text-2xl font-bold tabular-nums ${hot ? "" : "text-royal-deep"}`}>{value}</div>
      <div className={`text-[10.5px] font-medium uppercase tracking-wider ${hot ? "text-[#93C5FD]" : "text-[#3B82F6]"}`}>{label}</div>
      <div className={`mt-2 text-xs ${hot ? "text-[#CBD5E1]" : "text-muted"}`}>{note && <>{note}<br /></>}Previous month ({monthName(before).split(" ")[0]}): {was}</div>
    </div>
  );
  const split = (title: string, list: ReturnType<typeof revenueBy>) => (
    <section className="ds-card p-5">
      <h2 className="mb-3 text-sm font-semibold text-ds-heading">{title}</h2>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-[11px] text-ds-text"><th className="pb-2 font-medium">Name</th><th className="pb-2 text-right font-medium">Days</th><th className="pb-2 text-right font-medium">Revenue</th></tr></thead>
        <tbody>{list.map((g) => <tr key={g.label} className="border-t border-ds-border"><td className="py-2 text-ds-heading">{g.label}</td><td className="py-2 text-right tabular-nums text-ds-text">{g.days}</td><td className="py-2 text-right font-medium tabular-nums text-ds-heading">{egp(g.total)}</td></tr>)}</tbody>
      </table>
    </section>
  );
  // the score is shown only for people who deliver the session
  const loadTable = (title: string, who: string, load: Load[], none: string, scored: boolean, note?: string) => {
    const top = Math.max(1, ...load.map((l) => l.hours));
    const num = "py-2 pl-3 text-right tabular-nums text-ds-text";
    const head = "pb-2 pl-3 text-right font-medium";
    return (
      <section className="ds-card overflow-x-auto p-5">
        <h2 className="mb-3 text-sm font-semibold text-ds-heading">{title}</h2>
        {load.length === 0 ? <p className="text-sm text-ds-text">{none} in {monthName(month)}.</p> : (
          <table className="w-full min-w-[640px] table-fixed text-sm">
            <thead><tr className="text-left text-[11px] text-ds-text"><th className="w-[22%] pb-2 font-medium">{who}</th><th className="w-[24%] pb-2 font-medium" aria-hidden /><th className={head}>Hours</th><th className={head}>B2B days</th><th className={head}>B2C sessions</th><th className={head}>Sessions in {monthName(before).split(" ")[0]}</th>{scored && <th className={head}>Average score</th>}</tr></thead>
            <tbody>
              {load.map((l) => (
                <tr key={l.key} className="border-t border-ds-border">
                  <td className="py-2 pr-3 text-ds-heading">{l.name}</td>
                  <td className="py-2"><div className="h-3 rounded-r bg-ds-primary" title={`${l.name}: ${l.hours.toFixed(1)} hours`} style={{ width: `${(l.hours / top) * 100}%` }} /></td>
                  <td className="py-2 pl-3 text-right font-semibold tabular-nums text-ds-heading">{l.hours.toFixed(1).replace(/\.0$/, "")}</td>
                  <td className={num}>{l.b2b}</td>
                  <td className={num}>{l.b2c}</td>
                  <td className={num}>{l.before}</td>
                  {scored && <td className={num}>{l.score == null ? "—" : `${one(l.score)} (${l.responses})`}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {note && load.length > 0 && <p className="mt-3 text-xs text-ds-text">{note}</p>}
      </section>
    );
  };
  // the calendar starts in November 2026; before that only the finance sheet has numbers
  const count = (n: number, m: string) => (days.some((d) => d.date.startsWith(m)) ? String(n) : "—");

  return (
    <div className="space-y-5">
      <PageHeader kicker="Admin" title="Management" lead={<>{monthName(month)} next to {monthName(before)}{month === current ? `. ${now.delivered} of ${now.b2b + now.b2c} sessions are delivered so far.` : "."}</>} actions={collections && <Link href="/collections" className="btn">Collections</Link>} />
      <form action="/management">
        <AutoSelect name="month" defaultValue={month} className="input w-48 py-1.5" aria-label="Month">
          {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </AutoSelect>
        <noscript><button className="btn-ghost btn-sm ml-2">Show</button></noscript>
      </form>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tile("B2B revenue", now.revenue == null ? "—" : egp(now.revenue), prev.revenue == null ? "—" : egp(prev.revenue), now.revenue == null ? undefined : `Fully collected so far: ${egp(now.collected)}`, true)}
        {tile("B2B training days", count(now.b2b, month), count(prev.b2b, before))}
        {tile("B2C sessions", count(now.b2c, month), count(prev.b2c, before))}
        {tile("Average daily rate", now.rate == null ? "—" : egp(now.rate), prev.rate == null ? "—" : egp(prev.rate), now.rate == null ? undefined : `Revenue ÷ ${now.sheetDays} days in the finance sheet`)}
        {tile("Average score out of 10", one(now.score), one(prev.score), `${now.responses} ${now.responses === 1 ? "answer" : "answers"}`)}
        {tile("NPS (−100 to 100)", fmtNps(now.nps), fmtNps(prev.nps))}
      </div>
      {bars.length > 0 && (
        <section className="ds-card p-5">
          <h2 className="mb-4 text-sm font-semibold text-ds-heading">B2B revenue by month (EGP)</h2>
          <div className="overflow-x-auto">
            <div className="flex min-w-[560px] items-end gap-3" role="img" aria-label={bars.map((b) => `${monthName(b.month)}: ${egp(b.total)}`).join(", ")}>
              {bars.map((b) => (
                <Link key={b.month} href={`/management?month=${b.month}`} title={`${monthName(b.month)}: ${egp(b.total)}`} className="group flex flex-1 flex-col items-center">
                  <div className="flex h-44 w-full flex-col items-center justify-end border-b border-ds-border">
                    <span className="mb-1 text-[11px] tabular-nums text-ds-text">{short(b.total)}</span>
                    <div className="w-full max-w-10 rounded-t bg-ds-primary group-hover:opacity-80" style={{ height: `${(b.total / topBar) * 145}px` }} />
                  </div>
                  <span className={`mt-1 text-[11px] ${b.month === month ? "font-semibold text-ds-heading" : "text-ds-text"}`}>{shortMonth(b.month)}</span>
                </Link>
              ))}
            </div>
          </div>
          <p className="mt-3 text-xs text-ds-text">Months after {monthName(current)} hold what is booked so far.</p>
        </section>
      )}
      {rows.length > 0 && <div className="grid gap-5 lg:grid-cols-2">{split("Revenue by Growth member", revenueBy(rows, (r) => r.growth))}{split("Revenue by category", revenueBy(rows, (r) => r.category))}</div>}
      {loadTable("Trainer load", "Trainer", trainerLoad(month, days, scores), "No sessions with a trainer", true)}
      {loadTable("Co-facilitator load", "Co-facilitator", helpers("cofacilitators"), "No co-facilitators", true)}
      {loadTable("Shadower load", "Shadower", helpers("shadowers"), "No shadowers", false)}
      {loadTable("Backup trainer load", "Backup trainer", helpers("backups"), "No backup trainers", false, "Hours of the sessions they are on standby for, not hours worked.")}
      <p className="text-xs text-muted">Sessions and feedback come from this system; cancelled days and onboarding sessions are left out. A score is the session&apos;s own, so a co-facilitator shares it with the trainer. Revenue comes from the finance sheet{snap ? `, read on ${fmtDateTime(snap.synced_at)}` : ", which hasn't been read yet"}, so its days can differ from the calendar&apos;s.</p>
    </div>
  );
}
