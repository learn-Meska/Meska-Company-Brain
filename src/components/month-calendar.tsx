import Link from "next/link";
import type { ReactNode } from "react";
import { fmtTime, isMonth, todayISO } from "@/lib/format";
import type { BookingRow } from "@/lib/notify";
import { MonthPicker } from "@/components/calendar-filters";
import { b2cNote, type B2CStatus } from "@/lib/b2c";
import { SUPPORT, SUPPORT_ROLES, supportIds } from "@/lib/phase";
import { FeedbackShare } from "@/components/feedback-share";
import { offersB2CQr } from "@/lib/b2c-feedback";
import type { GlanceCard } from "@/lib/all-trainings";

// A B2C session uploaded on /admin/b2c (table b2c_sessions), shown beside the bookings.
export type B2CCard = {
  id: string;
  feedback_token: string;
  program: string;
  cohort: string;
  session: string;
  date: string;
  start_time: string;
  end_time: string;
  location: string | null;
  trainer_name: string | null;
  trainer_id: string | null;
  cofacilitator_id?: string | null;
  shadower_ids?: string[] | null;
  status: B2CStatus;
  delivered: boolean;
  format: string;
};
export const B2C_CARD_SELECT = "id, feedback_token, program, cohort, session, date, start_time, end_time, location, trainer_name, trainer_id, cofacilitator_id, shadower_ids, status, delivered, format";

export const NOTE: Record<string, string> = {
  needs_trainer: "bg-[#FDE2EC] border-[#F4A9C4]",
  confirmed: "bg-[#FFF3A3] border-[#F2DD6B]",
  awaiting_trainer: "bg-[#DCE8FF] border-[#A9C4F5]",
  pending_approval: "bg-[#FFE0CC] border-[#F5B48C]",
  delivered: "bg-[#D5F5E1] border-[#86D3A8]",
};
// The look-only cards of "All trainings".
const MINE = "bg-[#DCE8FF] border-[#2563EB]";
const OTHERS = "bg-[#F6F9FF] border-[#C9D5EA]";
// A day the trainer marked as delivered turns green, whatever its status.
const noteFor = (b: BookingRow) => NOTE[b.finished_at ? "delivered" : b.status];

export function monthGrid(m: unknown) {
  const month = isMonth(m) ? m : todayISO().slice(0, 7);
  const [y, mm] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, mm - 1, 1));
  const lead = first.getUTCDay();
  const count = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  // Only this month's days: the weekday columns before the 1st and after the last day stay empty.
  const days = Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const weeks = Math.ceil((lead + count) / 7);
  const cells: (string | null)[] = Array.from({ length: weeks * 7 }, (_, i) => days[i - lead] ?? null);
  return {
    month,
    y,
    mm,
    first,
    days,
    from: days[0],
    to: days[count - 1],
    cells,
    prev: new Date(Date.UTC(y, mm - 2, 1)).toISOString().slice(0, 7),
    next: new Date(Date.UTC(y, mm, 1)).toISOString().slice(0, 7),
  };
}

function CardShell({ href, className, children }: { href: string | null; className: string; children: ReactNode }) {
  if (!href) return <div className={className}>{children}</div>;
  return (
    <Link href={href} className={`${className} transition hover:-translate-y-0.5`}>
      {children}
    </Link>
  );
}

// The big monthly board (Sunday first) with one sticky-note card per training.
export function MonthCalendar({
  grid,
  bookings,
  href,
  title,
  showTrainer = true,
  toolbar,
  qs,
  path,
  params = {},
  available,
  tag,
  notice,
  sessions = [],
  b2cQr = false,
  sessionHref,
  siteUrl,
  people,
  helping,
  shooting,
  glance,
}: {
  grid: ReturnType<typeof monthGrid>;
  bookings: BookingRow[];
  // where a card opens; null when this viewer can only look at it
  href: (b: BookingRow) => string | null;
  title: (b: BookingRow) => string;
  showTrainer?: boolean;
  toolbar?: ReactNode;
  qs: (month: string) => string;
  // the calendar's path and its other search params, for the month picker
  path: string;
  params?: Record<string, string>;
  // date -> free slots, shown in green when a single trainer is picked
  available?: Map<string, string[]>;
  // a small label on each card, e.g. the deal's segment (B2B)
  tag?: (b: BookingRow) => string | undefined;
  // a line above the board, e.g. why a filter shows nothing
  notice?: ReactNode;
  // B2C sessions on the board
  sessions?: B2CCard[];
  // where a B2C card opens (its ticket); null when this viewer can only look at it
  sessionHref?: (x: B2CCard) => string | null;
  // show the feedback QR download on upcoming B2C sessions that aren't cancelled (booking team, or the trainer's own calendar)
  b2cQr?: boolean;
  // the site's address, for the feedback link on those cards
  siteUrl?: string;
  // trainer id -> name, for the "Co-facilitator" and "Shadower" lines of a day that has them
  people?: Map<string, string>;
  // the viewer's own calendar: days and B2C sessions they only co-facilitate or shadow (labelled, with the trainer's name)
  helping?: Map<string, string>;
  // ids of the days and B2C sessions with a video shooting booked
  shooting?: Set<string>;
  // "All trainings" on a trainer's calendar: look-only cards, shown instead of bookings and sessions
  glance?: GlanceCard[];
}) {
  const byDay = new Map<string, BookingRow[]>();
  for (const b of bookings) byDay.set(b.date, [...(byDay.get(b.date) ?? []), b]);
  const b2cByDay = new Map<string, B2CCard[]>();
  for (const x of [...sessions].sort((a, b) => a.start_time.localeCompare(b.start_time))) b2cByDay.set(x.date, [...(b2cByDay.get(x.date) ?? []), x]);
  const glanceByDay = new Map<string, GlanceCard[]>();
  for (const c of glance ?? []) glanceByDay.set(c.date, [...(glanceByDay.get(c.date) ?? []), c]);
  const today = todayISO();
  const total = glance ? glance.length : bookings.length + sessions.length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <div className="text-7xl font-bold leading-none text-blue tabular-nums">{grid.mm}</div>
          <div>
            <div className="text-2xl font-bold leading-tight">{grid.first.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" })}</div>
            <div className="text-xl font-semibold text-muted">{grid.y}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {toolbar}
          <MonthPicker path={path} params={params} month={grid.month} thisYear={Number(today.slice(0, 4))} />
          <Link href={qs(grid.prev)} className="btn-ghost btn-sm">← Prev</Link>
          <Link href={qs(today.slice(0, 7))} className="btn-ghost btn-sm">Today</Link>
          <Link href={qs(grid.next)} className="btn-ghost btn-sm">Next →</Link>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-muted">
        {glance ? (
          <>
            <span className="flex items-center gap-1.5"><i className={`h-3 w-3 rounded border ${MINE}`} /> Yours (details in My trainings)</span>
            <span className="flex items-center gap-1.5"><i className={`h-3 w-3 rounded border ${OTHERS}`} /> Other trainings</span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1.5"><i className={`h-3 w-3 rounded border ${NOTE.confirmed}`} /> Confirmed</span>
            <span className="flex items-center gap-1.5"><i className={`h-3 w-3 rounded border ${NOTE.awaiting_trainer}`} /> Pending: waiting for the trainer to confirm</span>
            {showTrainer && <span className="flex items-center gap-1.5"><i className={`h-3 w-3 rounded border ${NOTE.needs_trainer}`} /> Needs a trainer</span>}
            <span className="flex items-center gap-1.5"><i className={`h-3 w-3 rounded border ${NOTE.delivered}`} /> Training delivered</span>
            {available && <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-[#86D3A8] bg-[#DDF5E7]" /> Trainer available (free slot)</span>}
          </>
        )}
        <span>{total} {total === 1 ? "training" : "trainings"} this month</span>
      </div>
      {notice && <div className="rounded-lg border border-line bg-ice px-4 py-3 text-sm text-ink">{notice}</div>}
      <div className="overflow-x-auto pb-2">
        <div className="grid min-w-[900px] grid-cols-7 overflow-hidden rounded-xl border border-[#B9C3D6] bg-[#B9C3D6] [gap:1px]">
          {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d) => (
            <div key={d} className="bg-[#C9D5FB] py-2.5 text-center text-base font-bold text-navy">{d}</div>
          ))}
          {grid.cells.map((date, i) => {
            if (!date) return <div key={`empty-${i}`} aria-hidden className="min-h-36 bg-[#F4F5F7]" />;
            const dow = i % 7;
            const items = byDay.get(date) ?? [];
            const b2c = b2cByDay.get(date) ?? [];
            const free = available?.get(date);
            return (
              <div key={date} className={`min-h-36 p-2 ${free ? "bg-[#DDF5E7]" : "bg-white"} ${date === today ? "ring-2 ring-inset ring-blue" : ""}`}>
                <div className="mb-1 flex items-start justify-between gap-1">
                  <span className={`text-2xl font-bold ${dow === 0 ? "text-[#F0567A]" : dow === 6 ? "text-[#4CC3F0]" : "text-ink"}`}>{Number(date.slice(8))}</span>
                  {free && (
                    <span className="rounded-full bg-[#1F9D5B] px-1.5 py-0.5 text-[10px] font-semibold text-white" title="Marked available, not booked yet">
                      {free.map((s) => (s === "morning" ? "Morning" : "Evening")).join(" + ")}
                    </span>
                  )}
                </div>
                <div className="space-y-1.5">
                  {glanceByDay.get(date)?.map((c) => (
                    <div key={c.id} className={`rounded-sm border px-1.5 py-1 text-center text-[10.5px] leading-tight shadow-[1px_2px_3px_rgba(0,0,0,.12)] ${c.mine ? MINE : OTHERS}`}>
                      <div className="mb-0.5 flex flex-wrap justify-center gap-1">
                        <span className={`rounded-full px-1.5 py-px text-[9px] font-bold tracking-wide text-white ${c.kind === "B2C" ? "bg-[#7C3AED]" : "bg-navy"}`}>{c.kind}</span>
                        {c.mine && <span className="rounded-full bg-blue px-1.5 py-px text-[9px] font-bold tracking-wide text-white">Yours</span>}
                      </div>
                      <div className="break-words font-semibold">{c.title}</div>
                      <div><b>Trainer:</b> {c.trainer}</div>
                      <div><b>Time:</b> {fmtTime(c.start_time)} - {fmtTime(c.end_time)}</div>
                      <div className="break-words"><b>Location:</b> {c.where}</div>
                    </div>
                  ))}
                  {items.map((b) => (
                    <CardShell key={b.id} href={href(b)} className={`block rounded-sm border px-1.5 py-1 text-center text-[10.5px] leading-tight shadow-[1px_2px_3px_rgba(0,0,0,.12)] ${noteFor(b)}`}>
                      {helping?.has(b.id) && <div className="mb-0.5"><span className="rounded-full bg-[#0E7490] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-white">{helping.get(b.id)}</span></div>}
                      {tag?.(b) && <div className="mb-0.5"><span className="rounded-full bg-navy px-1.5 py-px text-[9px] font-bold tracking-wide text-white">{tag(b)}</span></div>}
                      {shooting?.has(b.id) && <div className="mb-0.5"><span className="rounded-full bg-[#DC2626] px-1.5 py-px text-[9px] font-bold tracking-wide text-white" title="Video shooting booked">🎥 Shooting</span></div>}
                      <div className="font-semibold">
                        {title(b)}
                        {b.finished_at && <span title="Training delivered"> ✓</span>}
                      </div>
                      {(showTrainer || helping?.has(b.id)) && <div><b>Trainer:</b> {b.trainers?.full_name ?? <i>needs a trainer</i>}</div>}
                      {people &&
                        SUPPORT_ROLES.map((r) => {
                          const names = supportIds(b, r).flatMap((id) => people.get(id) ?? []);
                          // on their own calendar the label above already says what they do
                          return names.length && helping?.get(b.id) !== SUPPORT[r].badge ? <div key={r}><b>{SUPPORT[r].label}{names.length > 1 ? "s" : ""}:</b> {names.join(", ")}</div> : null;
                        })}
                      <div><b>Time:</b> {fmtTime(b.start_time)} - {fmtTime(b.end_time)}</div>
                      <div className="truncate"><b>Location:</b> {b.location ?? ""}</div>
                    </CardShell>
                  ))}
                  {b2c.map((x) => {
                    const open = sessionHref?.(x) ?? null;
                    return (
                    <CardShell
                      key={x.id}
                      href={open}
                      className={`block rounded-sm border px-1.5 py-1 text-center text-[10.5px] leading-tight shadow-[1px_2px_3px_rgba(0,0,0,.12)] ${NOTE[b2cNote(x)] ?? NOTE.confirmed}`}
                    >
                      <div className="mb-0.5 flex flex-wrap justify-center gap-1">
                        {helping?.has(x.id) && <span className="rounded-full bg-[#0E7490] px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-white">{helping.get(x.id)}</span>}
                        <span className="rounded-full bg-[#7C3AED] px-1.5 py-px text-[9px] font-bold tracking-wide text-white">B2C</span>
                        {shooting?.has(x.id) && <span className="rounded-full bg-[#DC2626] px-1.5 py-px text-[9px] font-bold tracking-wide text-white" title="Video shooting booked">🎥 Shooting</span>}
                      </div>
                      <div className="font-semibold">
                        {x.program} {x.cohort} - {x.session}
                        {x.delivered && <span title="Training delivered"> ✓</span>}
                      </div>
                      {(showTrainer || helping?.has(x.id)) && <div><b>Trainer:</b> {x.trainer_name ?? <i>needs a trainer</i>}</div>}
                      {people &&
                        SUPPORT_ROLES.map((r) => {
                          const names = supportIds(x, r).flatMap((id) => people.get(id) ?? []);
                          return names.length && helping?.get(x.id) !== SUPPORT[r].badge ? <div key={r}><b>{SUPPORT[r].label}{names.length > 1 ? "s" : ""}:</b> {names.join(", ")}</div> : null;
                        })}
                      <div><b>Time:</b> {fmtTime(x.start_time)} - {fmtTime(x.end_time)}</div>
                      <div className="truncate"><b>Location:</b> {x.location ?? (x.format === "online" ? "Online" : "")}</div>
                      {/* a card that opens its ticket has the QR code there (a link can't hold another link) */}
                      {!open && b2cQr && offersB2CQr(x, today) && siteUrl && <div className="mt-1"><FeedbackShare size="sm" url={`${siteUrl}/f/${x.feedback_token}`} qrHref={`/b2c/${x.id}/qr`} /></div>}
                    </CardShell>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
