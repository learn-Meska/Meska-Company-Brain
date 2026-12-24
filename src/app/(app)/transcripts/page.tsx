import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { AutoSelect } from "@/components/auto-select";
import { can, requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { seesTranscripts } from "@/lib/team-access";
import { isAudioPath, isTranscriptPath } from "@/lib/files";
import { isMonth, todayISO } from "@/lib/format";
import { db, fetchAll } from "@/lib/supabase";

type Day = { id: string; deal_id: string | null; program_name: string; day_number: number; date: string; trainers: { full_name: string } | null };
type File = { id: string; booking_id: string; file_path: string; created_at: string };
type Session = { id: string; program: string; cohort: string; session: string; day_number: number; date: string; status: string; trainer_name: string | null };
type SessionFile = { id: string; b2c_session_id: string; kind: string; file_path: string; created_at: string };
type Row = { id: string; date: string; client: string; training: string; day_number: number; trainer: string | null; b2c: boolean };

const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

// Every delivered training day and B2C session by month and week, with its transcript PDF, or why there is none.
export default async function TranscriptsPage({ searchParams }: PageProps<"/transcripts">) {
  const me = await requireUser();
  if (!seesTranscripts(me)) redirect("/");
  const team = can(me, "te.dashboard");
  const params = await searchParams;
  const today = todayISO();

  const [days, deals, files, sessions, sessionFiles, summaries] = await Promise.all([
    fetchAll<Day>((from, to) => db().from("bookings").select("id, deal_id, program_name, day_number, date, trainers(full_name)").eq("status", "confirmed").lte("date", today).order("id").range(from, to)),
    fetchAll<{ id: string; company_name: string | null }>((from, to) => db().from("deals").select("id, company_name").order("id").range(from, to)),
    fetchAll<File>((from, to) => db().from("booking_materials").select("id, booking_id, file_path, created_at").eq("kind", "brief").order("id").range(from, to)),
    fetchAll<Session>((from, to) => db().from("b2c_sessions").select("id, program, cohort, session, day_number, date, status, trainer_name").neq("status", "cancelled").lte("date", today).order("id").range(from, to)),
    fetchAll<SessionFile>((from, to) => db().from("b2c_materials").select("id, b2c_session_id, kind, file_path, created_at").in("kind", ["audio", "transcript"]).order("id").range(from, to)),
    fetchAll<{ session_id: string }>((from, to) => db().from("session_summaries").select("session_id").order("session_id").range(from, to)),
  ]);
  const failed = [days, deals, files, sessions, sessionFiles, summaries].find((r) => r.error);
  if (failed) {
    console.error("[transcripts]", failed.error);
    return (
      <div className="space-y-5">
        <PageHeader kicker="Training Excellence" title={<>Transcripts</>} />
        <p className="rounded-xl bg-bad-bg px-4 py-3 text-sm text-bad">The transcripts couldn&apos;t load. Please refresh and try again.</p>
      </div>
    );
  }

  const summed = new Set(summaries.data.map((x) => x.session_id));
  const company = new Map(deals.data.map((d) => [d.id, d.company_name]));
  const transcript = new Map<string, Pick<File, "id" | "created_at">>();
  const audio = new Set<string>();
  for (const f of [...files.data, ...sessionFiles.data.map((x) => ({ ...x, booking_id: x.b2c_session_id }))]) {
    if (isAudioPath(f.file_path)) audio.add(f.booking_id);
    else if (isTranscriptPath(f.file_path)) {
      const prev = transcript.get(f.booking_id);
      if (!prev || prev.created_at < f.created_at) transcript.set(f.booking_id, f);
    }
  }

  // a session whose trainer never pressed Confirm still counts once it has a recording
  const all: Row[] = [
    ...days.data.map((d) => ({ id: d.id, date: d.date, client: (d.deal_id && company.get(d.deal_id)) || d.program_name, training: d.program_name, day_number: d.day_number, trainer: d.trainers?.full_name ?? null, b2c: false })),
    ...sessions.data
      .filter((s) => s.status === "confirmed" || audio.has(s.id) || transcript.has(s.id))
      .map((s) => ({ id: s.id, date: s.date, client: `${s.program} ${s.cohort}`, training: s.session, day_number: s.day_number, trainer: s.trainer_name, b2c: true })),
  ];

  const type = params.type === "b2b" || params.type === "b2c" ? params.type : "";
  const months = [...new Set(all.map((d) => d.date.slice(0, 7)))].sort().reverse();
  const month = isMonth(params.month) && months.includes(params.month) ? params.month : (months[0] ?? today.slice(0, 7));
  const inMonth = all.filter((d) => d.date.startsWith(month) && (!type || d.b2c === (type === "b2c")));
  const clients = [...new Set(inMonth.map((d) => d.client))].sort((a, b) => a.localeCompare(b));
  const client = typeof params.client === "string" && clients.includes(params.client) ? params.client : "";
  const rows = inMonth.filter((d) => !client || d.client === client).sort((a, b) => a.date.localeCompare(b.date) || a.client.localeCompare(b.client) || a.day_number - b.day_number);

  // Weeks of the month: 1–7, 8–14, 15–21, 22–28, 29–end.
  const weeks = new Map<number, typeof rows>();
  for (const r of rows) {
    const w = Math.ceil(Number(r.date.slice(8, 10)) / 7);
    weeks.set(w, [...(weeks.get(w) ?? []), r]);
  }
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const short = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  const weekLabel = (w: number) => `Week ${w} · ${(w - 1) * 7 + 1}–${Math.min(w * 7, lastDay)} ${short}`;

  const done = rows.filter((r) => transcript.has(r.id)).length;
  const pending = rows.filter((r) => !transcript.has(r.id) && audio.has(r.id)).length;
  const stat = (n: number, label: string, hot = false) => (
    <div className={`rounded-xl p-3 ${hot ? "stat-hot text-white" : "border border-ice2 bg-ice"}`}>
      <div className={`text-2xl font-bold tabular-nums ${hot ? "" : "text-royal-deep"}`}>{n}</div>
      <div className={`text-[10.5px] font-medium uppercase tracking-wider ${hot ? "text-[#93C5FD]" : "text-[#3B82F6]"}`}>{label}</div>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader kicker="Training Excellence" title={<>Transcripts</>} lead={<>Every delivered training day and B2C session, with its transcript. New audio is transcribed every day at 5 PM.</>} />

      <form className="flex flex-wrap items-center gap-2" action="/transcripts">
        <AutoSelect name="month" defaultValue={month} className="input w-44 py-1.5" aria-label="Month">
          {months.length === 0 && <option value={month}>{monthLabel(month)}</option>}
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </AutoSelect>
        <AutoSelect name="type" defaultValue={type} className="input w-36 py-1.5" aria-label="Type">
          <option value="">B2B and B2C</option>
          <option value="b2b">B2B</option>
          <option value="b2c">B2C</option>
        </AutoSelect>
        <AutoSelect name="client" defaultValue={client} className="input w-60 py-1.5" aria-label="Client or cohort">
          <option value="">All clients and cohorts</option>
          {clients.map((c) => <option key={c} value={c}>{c}</option>)}
        </AutoSelect>
        <noscript><button className="btn-ghost btn-sm">Show</button></noscript>
        {client && <Link href={`/transcripts?month=${month}${type ? `&type=${type}` : ""}`} className="text-sm text-blue hover:underline">Show all</Link>}
      </form>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stat(rows.length, "Training days", true)}
        {stat(done, "Transcribed")}
        {stat(pending, "Transcribing at 5 PM")}
        {stat(rows.length - done - pending, "No audio")}
      </div>

      {rows.length === 0 && <p className="card text-center text-sm text-muted">No delivered training days in {monthLabel(month)}.</p>}
      {[...weeks.entries()].map(([w, list]) => (
        <section key={w} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-royal">{weekLabel(w)}</h2>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead>
                <tr><th className="w-32">Date</th><th>Client / cohort</th><th>Training</th><th className="w-16">Day</th><th>Trainer</th><th className="w-60">Transcript</th></tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{dayLabel(r.date)}</td>
                    <td className="font-medium">{r.client}{r.b2c && <span className="chip ml-2">B2C</span>}</td>
                    <td>{team ? <Link href={r.b2c ? `/b2c/${r.id}` : `/bookings/${r.id}`} className="text-blue hover:underline">{r.training}</Link> : r.training}</td>
                    <td>Day {r.day_number}</td>
                    <td>{r.trainer ?? "—"}</td>
                    <td>
                      {transcript.has(r.id) ? (
                        <div className="flex items-center gap-3">
                          <a href={`/transcripts/${transcript.get(r.id)!.id}`} className="btn btn-sm whitespace-nowrap">Download PDF</a>
                          {summed.has(r.id) && <Link href={`/summaries/${r.b2c ? "b2c" : "b2b"}/${r.id}`} className="text-sm text-blue hover:underline">Summary</Link>}
                        </div>
                      ) : audio.has(r.id) ? (
                        <span className="badge bg-warn-bg text-warn">Transcribing at 5 PM</span>
                      ) : (
                        <span className="text-xs text-muted">No audio file attached</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
