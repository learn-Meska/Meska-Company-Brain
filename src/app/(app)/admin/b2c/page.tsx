import { PageHeader } from "@/components/page-header";
import { Form, Submit } from "@/components/form";
import { B2CUploader } from "@/components/b2c-uploader";
import { B2CCreateForm } from "@/components/b2c-create-form";
import { requireAccess } from "@/lib/auth";
import { db, fetchAll } from "@/lib/supabase";
import { fmtDate } from "@/lib/format";
import { B2C_COHORT_COLUMNS, B2C_COHORT_SHEET, type B2CStatus } from "@/lib/b2c";
import { removeB2CCohort } from "./actions";

type S = { program: string; cohort: string; day_number: number; date: string; status: B2CStatus; delivered: boolean; trainer_id: string | null; trainer_name: string | null };

const short = (d: string) => fmtDate(d, { day: "numeric", month: "short", year: "numeric" });

const GUIDE: [string, string][] = [
  ["Course", "Course name, e.g. AI Copilot Diploma"],
  ["Cohort", "Cohort code, e.g. W17. Rows with the same Course + Cohort are one cohort (at least 2 sessions)"],
  ["Session title", "e.g. Onboarding, Session 1, Q&A 1 (empty: Session 1, 2…)"],
  ["Date", "An Excel date (or 2027-03-01, or 01/03/2027)"],
  ["Start / End", "Excel times, End after Start"],
  ["Format", "Online or Offline, per session"],
  ["Zoom link", "Online sessions: optional https:// link"],
  ["Location", "Offline sessions: required"],
  ["Trainer", "Trainer's name as on their profile, or empty for Needs a trainer"],
];

export default async function B2CPage() {
  const me = await requireAccess("te.b2c");
  const canRemove = me.role === "admin";
  const { data } = await fetchAll<S>((from, to) => db().from("b2c_sessions").select("program, cohort, day_number, date, status, delivered, trainer_id, trainer_name").order("id").range(from, to));
  const { data: active } = await db().from("trainers").select("id, full_name").eq("active", true).order("full_name");
  const lastDay = new Map<string, { program: string; cohort: string; lastDay: number }>();
  for (const s of data) {
    const k = `${s.program}|${s.cohort}`;
    lastDay.set(k, { program: s.program, cohort: s.cohort, lastDay: Math.max(lastDay.get(k)?.lastDay ?? 0, s.day_number) });
  }
  const cohorts = new Map<string, { program: string; cohort: string; sessions: number; first: string; last: string; delivered: number; needs: number; unlinked: number }>();
  for (const s of data) {
    const k = `${s.program}|${s.cohort}`;
    const c = cohorts.get(k) ?? { program: s.program, cohort: s.cohort, sessions: 0, first: s.date, last: s.date, delivered: 0, needs: 0, unlinked: 0 };
    c.sessions++;
    if (s.date < c.first) c.first = s.date;
    if (s.date > c.last) c.last = s.date;
    if (s.delivered) c.delivered++;
    if (s.status === "needs_trainer") c.needs++;
    if (s.trainer_name && !s.trainer_id) c.unlinked++;
    cohorts.set(k, c);
  }
  const list = [...cohorts.values()].sort((a, b) => b.first.localeCompare(a.first));
  return (
    <div className="space-y-6">
      <PageHeader
        kicker="B2C"
        title={<>Add B2C data</>}
        lead={<>Create a cohort here (choose the number of sessions, then each session&apos;s title, date, time and trainer), or upload the B2C template (the same columns) for one or more cohorts at once. The file is checked first; after you upload it, every session shows on the calendar as a B2C training. A session already on the calendar is never added twice.</>}
      />
      <section className="card space-y-4">
        <div>
          <h2 className="text-base font-semibold text-ds-heading">Create a cohort</h2>
          <p className="text-sm text-muted">A whole cohort without a sheet: choose the number of sessions, then each session&apos;s title, date, time and trainer. They show on the calendar right away; trainers you pick are emailed to confirm.</p>
        </div>
        <B2CCreateForm trainers={(active ?? []) as { id: string; full_name: string }[]} cohorts={[...lastDay.values()]} />
      </section>
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ds-heading">Upload sessions</h2>
            <p className="text-sm text-muted">The same columns as the Create a cohort table: {B2C_COHORT_COLUMNS.join(", ")} (sheet &quot;{B2C_COHORT_SHEET}&quot;). One row per session; one file can hold several cohorts. Day numbers follow each cohort&apos;s last day.</p>
          </div>
          <a href="/admin/b2c/template" className="btn-ghost btn-sm">Download empty template</a>
        </div>
        <B2CUploader />
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-ink">What each column needs</summary>
          <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]">
            {GUIDE.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="font-semibold text-ink">{k}</dt>
                <dd className="text-muted">{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      </section>
      <section className="card overflow-x-auto p-0">
        <div className="px-4 pt-4 pb-2">
          <h2 className="text-base font-semibold text-ds-heading">Uploaded cohorts</h2>
          <p className="text-sm text-muted">{data.length} session{data.length === 1 ? "" : "s"} in {list.length} cohort{list.length === 1 ? "" : "s"}.</p>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Program</th>
              <th>Cohort</th>
              <th className="text-right">Sessions</th>
              <th>Dates</th>
              <th className="text-right">Delivered</th>
              <th className="text-right">Needs trainer</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={7} className="py-8 text-center text-muted">No B2C sessions uploaded yet.</td>
              </tr>
            )}
            {list.map((c) => (
              <tr key={c.program + c.cohort}>
                <td className="font-medium">{c.program}</td>
                <td>
                  {c.cohort}
                  {c.unlinked > 0 && <div className="text-xs text-muted">{c.unlinked} without a trainer profile</div>}
                </td>
                <td className="text-right tabular-nums">{c.sessions}</td>
                <td className="whitespace-nowrap">{short(c.first)} – {short(c.last)}</td>
                <td className="text-right tabular-nums">{c.delivered}</td>
                <td className="text-right tabular-nums">{c.needs}</td>
                <td className="text-right">
                  {canRemove && (
                    <Form action={removeB2CCohort}>
                      <input type="hidden" name="program" value={c.program} />
                      <input type="hidden" name="cohort" value={c.cohort} />
                      <Submit className="btn-ghost btn-sm" pending="Removing…">Remove</Submit>
                    </Form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
