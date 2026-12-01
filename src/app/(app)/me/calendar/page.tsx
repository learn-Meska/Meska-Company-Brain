import { B2C_CARD_SELECT, MonthCalendar, monthGrid, type B2CCard } from "@/components/month-calendar";
import { requireTrainer } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { trainerTitle } from "@/lib/format";
import { shadowerNames } from "@/lib/shadowing";
import { BOOKING_SELECT, type BookingRow } from "@/lib/notify";

export default async function MyCalendarPage({ searchParams }: PageProps<"/me/calendar">) {
  const me = await requireTrainer();
  const { m } = await searchParams;
  const grid = monthGrid(m);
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
  // the days they only shadow: shown, never opened (the ticket is the trainer's)
  const { data: shadowed } = me.trainer_id
    ? await db().from("bookings").select(BOOKING_SELECT).eq("shadower_id", me.trainer_id).in("status", ["needs_trainer", "awaiting_trainer", "confirmed"]).gte("date", grid.from).lte("date", grid.to).order("start_time")
    : { data: [] };
  const own = (data ?? []) as BookingRow[];
  const watch = (shadowed ?? []) as BookingRow[];
  const shadowing = new Set(watch.map((b) => b.id));
  return (
    <MonthCalendar
      grid={grid}
      bookings={[...own, ...watch].sort((a, b) => a.start_time.localeCompare(b.start_time))}
      href={(b) => (shadowing.has(b.id) ? null : `/me/bookings/${b.id}`)}
      shadowing={shadowing}
      shadowers={await shadowerNames(own)}
      title={(b) => trainerTitle(b)}
      showTrainer={false}
      sessions={(b2c ?? []) as B2CCard[]}
      b2cQr
      qs={(mo) => `/me/calendar?m=${mo}`}
      path="/me/calendar"
    />
  );
}
