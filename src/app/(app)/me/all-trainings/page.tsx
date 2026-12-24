import { MonthCalendar, monthGrid } from "@/components/month-calendar";
import { TrainingsSwitch } from "@/components/trainings-switch";
import { requireTrainer } from "@/lib/auth";
import { todayISO } from "@/lib/format";
import { db } from "@/lib/supabase";
import { GLANCE_BOOKING_SELECT, GLANCE_BOOKING_STATUSES, GLANCE_SESSION_SELECT, glanceCards, type GlanceBooking, type GlanceSession, type SaidRow } from "@/lib/all-trainings";

// Every B2B day and B2C session of the month, where a trainer says which ones they're available for (see src/lib/all-trainings.ts).
export default async function AllTrainingsPage({ searchParams }: PageProps<"/me/all-trainings">) {
  const me = await requireTrainer();
  const { m } = await searchParams;
  const grid = monthGrid(m);
  const today = todayISO();
  const [b2b, b2c, said] = await Promise.all([
    db().from("bookings").select(GLANCE_BOOKING_SELECT).in("status", GLANCE_BOOKING_STATUSES).gte("date", grid.from).lte("date", grid.to),
    db().from("b2c_sessions").select(GLANCE_SESSION_SELECT).neq("status", "cancelled").gte("date", grid.from).lte("date", grid.to),
    db().from("training_availability").select("session_id, trainer_id, date, start_time, end_time").eq("trainer_id", me.trainer_id).gte("date", grid.from).lte("date", grid.to),
  ]);
  return (
    <MonthCalendar
      grid={grid}
      bookings={[]}
      href={() => null}
      title={() => ""}
      glance={glanceCards((b2b.data ?? []) as unknown as GlanceBooking[], (b2c.data ?? []) as unknown as GlanceSession[], me.trainer_id, today, (said.data ?? []) as SaidRow[])}
      notice={b2b.error || b2c.error || said.error ? "Some trainings couldn't be loaded. Refresh the page to try again." : undefined}
      toolbar={<TrainingsSwitch all month={grid.month} />}
      qs={(mo) => `/me/all-trainings?m=${mo}`}
      path="/me/all-trainings"
    />
  );
}
