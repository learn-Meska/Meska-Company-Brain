import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Form, Submit } from "@/components/form";
import { requireUser } from "@/lib/auth";
import { ACTIVE_STATUSES, fmtTime, todayISO } from "@/lib/format";
import { booksShooting, type ShootingKind } from "@/lib/shooting";
import { db, fetchAll } from "@/lib/supabase";
import { setShooting } from "./actions";

type Day = {
  kind: ShootingKind;
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  title: string;
  location: string | null;
  trainer: string | null;
  shooting: boolean;
};

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// Every upcoming B2B training day and B2C session, with a button to book (or take off) a video shooting. Changes to a
// day with a shooting send an urgent email (src/lib/shooting-alerts.ts).
export default async function ShootingsPage({ searchParams }: PageProps<"/shootings">) {
  const me = await requireUser();
  if (!booksShooting(me)) redirect("/");
  const { q, only } = await searchParams;
  const search = typeof q === "string" ? q.trim().toLowerCase() : "";
  const onlyBooked = only === "1";
  const today = todayISO();

  const [b2b, b2c] = await Promise.all([
    fetchAll<{ id: string; date: string; start_time: string; end_time: string; program_name: string; day_number: number; location: string | null; shooting_booked_at: string | null; trainers: { full_name: string } | null }>((from, to) =>
      db()
        .from("bookings")
        .select("id, date, start_time, end_time, program_name, day_number, location, shooting_booked_at, trainers(full_name)")
        .in("status", ACTIVE_STATUSES)
        .gte("date", today)
        .order("id")
        .range(from, to),
    ),
    fetchAll<{ id: string; date: string; start_time: string; end_time: string; program: string; cohort: string | null; session: string | null; location: string | null; format: string | null; trainer_name: string | null; shooting_booked_at: string | null }>((from, to) =>
      db()
        .from("b2c_sessions")
        .select("id, date, start_time, end_time, program, cohort, session, location, format, trainer_name, shooting_booked_at")
        .neq("status", "cancelled")
        .gte("date", today)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (b2b.error || b2c.error) {
    console.error("[shootings]", b2b.error ?? b2c.error);
    return (
      <div className="space-y-5">
        <PageHeader kicker="Shootings" title="Shooting days" />
        <p className="rounded-xl bg-bad-bg px-4 py-3 text-sm text-bad">The training days couldn&apos;t load. Please refresh and try again.</p>
      </div>
    );
  }

  const days: Day[] = [
    ...b2b.data.map((b) => ({ kind: "b2b" as const, id: b.id, date: b.date, start_time: b.start_time, end_time: b.end_time, title: `${b.program_name} — Day ${b.day_number}`, location: b.location, trainer: b.trainers?.full_name ?? null, shooting: !!b.shooting_booked_at })),
    ...b2c.data.map((s) => ({
      kind: "b2c" as const,
      id: s.id,
      date: s.date,
      start_time: s.start_time,
      end_time: s.end_time,
      title: `${[s.program, s.cohort].filter(Boolean).join(" ")}${s.session ? ` — ${s.session}` : ""}`,
      location: s.location ?? (s.format === "online" ? "Online" : null),
      trainer: s.trainer_name,
      shooting: !!s.shooting_booked_at,
    })),
  ]
    .filter((d) => (!onlyBooked || d.shooting) && (!search || d.title.toLowerCase().includes(search)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
  const booked = days.filter((d) => d.shooting).length;

  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Shootings"
        title="Shooting days"
        lead="Book a video shooting on any upcoming training day or B2C session. If that day's date, time, location or format changes, or it is cancelled, you get an urgent email at once."
      />
      <form className="card flex flex-wrap items-end gap-3 p-4" action="/shootings">
        <label className="min-w-56 flex-1 text-sm">
          <span className="label">Search a training</span>
          <input name="q" defaultValue={search} className="input" placeholder="Client, course or cohort" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="only" value="1" defaultChecked={onlyBooked} /> Only days with a shooting
        </label>
        <button className="btn">Show</button>
      </form>
      <p className="text-sm text-muted">
        {days.length} upcoming day{days.length === 1 ? "" : "s"} · {booked} with a shooting booked
      </p>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-navy text-left text-[11px] uppercase tracking-wide text-white">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Time</th>
              <th className="px-3 py-2">Training</th>
              <th className="px-3 py-2">Location</th>
              <th className="px-3 py-2">Trainer</th>
              <th className="px-3 py-2">Shooting</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={`${d.kind}:${d.id}`} className={`border-t border-line ${d.shooting ? "bg-[#FEF2F2]" : ""}`}>
                <td className="whitespace-nowrap px-3 py-2">{dayLabel(d.date)}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  {fmtTime(d.start_time)} – {fmtTime(d.end_time)}
                </td>
                <td className="px-3 py-2">
                  <span className={`mr-1.5 rounded-full px-1.5 py-px text-[9px] font-bold text-white ${d.kind === "b2c" ? "bg-[#7C3AED]" : "bg-navy"}`}>{d.kind === "b2c" ? "B2C" : "B2B"}</span>
                  <span className="font-medium">{d.title}</span>
                </td>
                <td className="px-3 py-2">{d.location ?? "—"}</td>
                <td className="px-3 py-2">{d.trainer ?? <i className="text-muted">needs a trainer</i>}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  <Form action={setShooting}>
                    <input type="hidden" name="kind" value={d.kind} />
                    <input type="hidden" name="id" value={d.id} />
                    <input type="hidden" name="on" value={d.shooting ? "0" : "1"} />
                    {d.shooting ? (
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-[#DC2626] px-2 py-0.5 text-[11px] font-bold text-white">🎥 Booked</span>
                        <Submit className="btn-ghost text-xs" pending="Cancelling…">
                          Cancel
                        </Submit>
                      </div>
                    ) : (
                      <Submit className="btn text-xs" pending="Booking…">
                        Book shooting
                      </Submit>
                    )}
                  </Form>
                </td>
              </tr>
            ))}
            {!days.length && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  No upcoming days{onlyBooked ? " with a shooting" : ""}{search ? " match that search" : ""}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
