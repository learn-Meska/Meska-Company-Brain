import { PageHeader } from "@/components/page-header";
import Link from "next/link";
import { RespondList } from "@/components/respond-list";
import { StatusBadge } from "@/components/status";
import { requireTrainer } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { deliveryState, isReopened } from "@/lib/delivery";
import { deliveryAnyTime } from "@/lib/feedback-mode";
import { fmtDate, fmtTime, todayISO, trainerTitle } from "@/lib/format";
import { b2bWhere } from "@/lib/all-trainings";
import { helpingLabel, onDayFilter, supportRole } from "@/lib/support";
import { BOOKING_SELECT, type BookingRow } from "@/lib/notify";

export default async function MyBookingsPage({ searchParams }: PageProps<"/me/bookings">) {
  const { declined } = await searchParams;
  const me = await requireTrainer();
  const { data } = await db()
    .from("bookings")
    .select(BOOKING_SELECT)
    .eq("trainer_id", me.trainer_id ?? "")
    .in("status", ["awaiting_trainer", "confirmed", "cancelled"])
    .order("date", { ascending: false })
    .order("start_time", { ascending: false });
  const rows = (data ?? []) as BookingRow[];
  const today = todayISO();
  // Upcoming days they co-facilitate, shadow or are a backup for (a backup never sees what could name the client): date, time, place and trainer, never the ticket.
  const { data: watch } = me.trainer_id
    ? await db().from("bookings").select(BOOKING_SELECT).or(onDayFilter(me.trainer_id)).in("status", ["needs_trainer", "awaiting_trainer", "confirmed"]).gte("date", today).order("date")
    : { data: [] };
  const helping = (watch ?? []) as BookingRow[];
  const anyTime = await deliveryAnyTime();
  // Days that need the trainer now come first: assignments to confirm or decline (also ones whose date already
  // passed), then sessions that started and aren't marked as delivered. They would otherwise sink into "Past".
  const waiting = rows.filter((b) => b.status === "awaiting_trainer").reverse();
  const answered = rows.filter((b) => b.status !== "awaiting_trainer");
  const due = answered.filter((b) => deliveryState(b, undefined, anyTime) === "ready");
  const upcoming = answered.filter((b) => !due.includes(b) && b.date >= today && b.status !== "cancelled");
  const other = answered.filter((b) => !due.includes(b) && !upcoming.includes(b));
  const Item = ({ b }: { b: BookingRow }) => {
    const state = deliveryState(b, undefined, anyTime);
    return (
      <Link href={`/me/bookings/${b.id}`} className={`card flex flex-wrap items-center justify-between gap-3 transition hover:border-blue ${state === "ready" ? "border-blue" : ""}`}>
        <div>
          <b>{trainerTitle(b)}</b>
          <div className="text-sm text-muted">{fmtDate(b.date)} · {fmtTime(b.start_time)} – {fmtTime(b.end_time)}</div>
          <div className="text-xs text-faint">{b.industry?.name} · {b.location ?? "Location TBC"}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {state === "ready" && <span className="badge bg-warn-bg text-warn">{isReopened(b) ? "Reopened · edit your report" : "Report due · mark as delivered"}</span>}
          {state === "done" && <span className="badge bg-good-bg text-good">Delivered</span>}
          <StatusBadge status={b.status} />
        </div>
      </Link>
    );
  };
  return (
    <div className="space-y-5">
      <PageHeader kicker="My trainings" title={<>Booked days</>} />
      {declined && <p className="rounded-xl bg-good-bg px-4 py-3 text-sm text-good">Your response was sent. Training Excellence will assign another trainer.</p>}
      <RespondList
        kind="b2b"
        items={waiting.map((b) => ({
          id: b.id,
          title: trainerTitle(b),
          when: `${fmtDate(b.date)} · ${fmtTime(b.start_time)} – ${fmtTime(b.end_time)}`,
          detail: [b.industry?.name, b.location ?? "Location TBC"].filter(Boolean).join(" · "),
          href: `/me/bookings/${b.id}`,
          past: b.date < today,
        }))}
      />
      {due.length > 0 && (
        <>
          <h2 className="h2">Needs your action</h2>
          <div className="space-y-2">{due.map((b) => <Item key={b.id} b={b} />)}</div>
        </>
      )}
      {(due.length > 0 || waiting.length > 0) && <h2 className="h2 pt-2">Upcoming</h2>}
      <div className="space-y-2">{upcoming.length ? upcoming.map((b) => <Item key={b.id} b={b} />) : <p className="card text-muted">{waiting.length ? "No confirmed trainings yet." : "No upcoming trainings."}</p>}</div>
      {helping.length > 0 && (
        <>
          <h2 className="h2 pt-2">Co-facilitating, shadowing and backup</h2>
          <div className="space-y-2">
            {helping.map((b) => (
              <div key={b.id} className="card">
                <b>{supportRole(b, me.trainer_id) ? trainerTitle(b) : "B2B training"}</b> <span className="badge bg-ice text-royal-deep">{helpingLabel(b, me.trainer_id)}</span>
                <div className="text-sm text-muted">{fmtDate(b.date)} · {fmtTime(b.start_time)} – {fmtTime(b.end_time)}</div>
                <div className="text-xs text-faint">With {b.trainers?.full_name ?? "a trainer to be assigned"} · {supportRole(b, me.trainer_id) ? (b.location ?? "Location TBC") : b2bWhere(b)}</div>
              </div>
            ))}
          </div>
        </>
      )}
      {other.length > 0 && (
        <>
          <h2 className="h2 pt-2">Past &amp; cancelled</h2>
          <div className="space-y-2">{other.map((b) => <Item key={b.id} b={b} />)}</div>
        </>
      )}
    </div>
  );
}
