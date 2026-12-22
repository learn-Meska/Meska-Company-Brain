import { MonthCalendar, monthGrid } from "@/components/month-calendar";
import { TrainingsSwitch } from "@/components/trainings-switch";
import { requireTrainer } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { GLANCE_BOOKING_SELECT, GLANCE_BOOKING_STATUSES, GLANCE_SESSION_SELECT, glanceCards, type GlanceBooking, type GlanceSession } from "@/lib/all-trainings";

// Every B2B day and B2C session of the month, to look at only (see src/lib/all-trainings.ts).
export default async function AllTrainingsPage({ searchParams }: PageProps<"/me/all-trainings">) {
  const me = await requireTrainer();
  const { m } = await searchParams;
  const grid = monthGrid(m);
  const [b2b, b2c] = await Promise.all([
    db().from("bookings").select(GLANCE_BOOKING_SELECT).in("status", GLANCE_BOOKING_STATUSES).gte("date", grid.from).lte("date", grid.to),
    db().from("b2c_sessions").select(GLANCE_SESSION_SELECT).neq("status", "cancelled").gte("date", grid.from).lte("date", grid.to),
  ]);
  return (
    <MonthCalendar
      grid={grid}
      bookings={[]}
      href={() => null}
      title={() => ""}
      glance={glanceCards((b2b.data ?? []) as unknown as GlanceBooking[], (b2c.data ?? []) as unknown as GlanceSession[], me.trainer_id)}
      notice={b2b.error || b2c.error ? "Some trainings couldn't be loaded. Refresh the page to try again." : undefined}
      toolbar={<TrainingsSwitch all month={grid.month} />}
      qs={(mo) => `/me/all-trainings?m=${mo}`}
      path="/me/all-trainings"
    />
  );
}
