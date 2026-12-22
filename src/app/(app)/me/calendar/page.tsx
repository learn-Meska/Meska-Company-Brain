import Link from "next/link";
import { siteUrl } from "@/lib/email";
import { B2C_CARD_SELECT, MonthCalendar, monthGrid, type B2CCard } from "@/components/month-calendar";
import { requireTrainer } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { b2cHref } from "@/lib/b2c-ticket";
import { trainerTitle } from "@/lib/format";
import { SUPPORT } from "@/lib/phase";
import { GLANCE_BOOKING_SELECT, GLANCE_BOOKING_STATUSES, GLANCE_SESSION_SELECT, glanceCards, type GlanceBooking, type GlanceSession } from "@/lib/all-trainings";
import { supportFilter, supportNames, supportRole } from "@/lib/support";
import { BOOKING_SELECT, type BookingRow } from "@/lib/notify";

// "My trainings" (their own, which open) or "All trainings" (everyone's, to look at only)
function ViewSwitch({ all, month }: { all: boolean; month: string }) {
  const cls = (on: boolean) => `${on ? "btn" : "btn-quiet"} btn-sm`;
  return (
    <div className="flex gap-2">
      <Link href={`/me/calendar?m=${month}`} aria-current={all ? undefined : "page"} className={cls(!all)}>My trainings</Link>
      <Link href={`/me/calendar?m=${month}&view=all`} aria-current={all ? "page" : undefined} className={cls(all)}>All trainings</Link>
    </div>
  );
}

export default async function MyCalendarPage({ searchParams }: PageProps<"/me/calendar">) {
  const me = await requireTrainer();
  const { m, view } = await searchParams;
  const grid = monthGrid(m);
  if (view === "all") {
    const [b2bAll, b2cAll] = await Promise.all([
      db().from("bookings").select(GLANCE_BOOKING_SELECT).in("status", GLANCE_BOOKING_STATUSES).gte("date", grid.from).lte("date", grid.to),
      db().from("b2c_sessions").select(GLANCE_SESSION_SELECT).neq("status", "cancelled").gte("date", grid.from).lte("date", grid.to),
    ]);
    return (
      <MonthCalendar
        grid={grid}
        bookings={[]}
        href={() => null}
        title={(b) => trainerTitle(b)}
        glance={glanceCards((b2bAll.data ?? []) as unknown as GlanceBooking[], (b2cAll.data ?? []) as unknown as GlanceSession[], me.trainer_id)}
        notice={b2bAll.error || b2cAll.error ? "Some trainings couldn't be loaded. Refresh the page to try again." : undefined}
        toolbar={<ViewSwitch all month={grid.month} />}
        qs={(mo) => `/me/calendar?m=${mo}&view=all`}
        path="/me/calendar"
        params={{ view: "all" }}
      />
    );
  }
  // the trainer's own B2C sessions (matched to their profile when uploaded)
  const { data: b2c } = await db()
    .from("b2c_sessions")
    .select(B2C_CARD_SELECT)
    .eq("trainer_id", me.trainer_id)
    .in("status", ["awaiting_trainer", "confirmed"])
    .gte("date", grid.from)
    .lte("date", grid.to)
    .order("start_time");
  const { data } = await db()
    .from("bookings")
    .select(BOOKING_SELECT)
    .eq("trainer_id", me.trainer_id)
    .in("status", ["awaiting_trainer", "confirmed"])
    .gte("date", grid.from)
    .lte("date", grid.to)
    .order("start_time");
  // the days they co-facilitate or shadow: shown, never opened (the ticket is the trainer's)
  const { data: helped } = me.trainer_id
    ? await db().from("bookings").select(BOOKING_SELECT).or(supportFilter(me.trainer_id)).in("status", ["needs_trainer", "awaiting_trainer", "confirmed"]).gte("date", grid.from).lte("date", grid.to).order("start_time")
    : { data: [] };
  // B2C sessions they co-facilitate or shadow: shown with a label, never opened
  const { data: b2cHelped } = me.trainer_id
    ? await db().from("b2c_sessions").select(B2C_CARD_SELECT).or(supportFilter(me.trainer_id)).in("status", ["needs_trainer", "awaiting_trainer", "confirmed"]).gte("date", grid.from).lte("date", grid.to).order("start_time")
    : { data: [] };
  const b2cWatch = (b2cHelped ?? []) as B2CCard[];
  const own = (data ?? []) as BookingRow[];
  const watch = (helped ?? []) as BookingRow[];
  // day id -> what they do there
  const helping = new Map([...watch, ...b2cWatch].map((b) => [b.id, SUPPORT[supportRole(b, me.trainer_id!) ?? "shadower"].badge as string]));
  return (
    <MonthCalendar
      grid={grid}
      toolbar={<ViewSwitch all={false} month={grid.month} />}
      bookings={[...own, ...watch].sort((a, b) => a.start_time.localeCompare(b.start_time))}
      href={(b) => (helping.has(b.id) ? null : `/me/bookings/${b.id}`)}
      helping={helping}
      people={await supportNames([...own, ...watch, ...b2cWatch])}
      title={(b) => trainerTitle(b)}
      showTrainer={false}
      sessionHref={(x) => b2cHref(me, x)}
      sessions={[...((b2c ?? []) as B2CCard[]), ...b2cWatch.filter((x) => x.trainer_id !== me.trainer_id)]}
      b2cQr
      siteUrl={siteUrl()}
      qs={(mo) => `/me/calendar?m=${mo}`}
      path="/me/calendar"
    />
  );
}
