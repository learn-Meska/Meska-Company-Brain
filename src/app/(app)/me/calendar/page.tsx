import { redirect } from "next/navigation";
import { siteUrl } from "@/lib/email";
import { B2C_CARD_SELECT, MonthCalendar, monthGrid, type B2CCard } from "@/components/month-calendar";
import { TrainingsSwitch } from "@/components/trainings-switch";
import { requireTrainer } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { b2cHref } from "@/lib/b2c-ticket";
import { trainerTitle } from "@/lib/format";
import { b2bWhere } from "@/lib/all-trainings";
import { helpingLabel, onDayFilter, supportNames, supportRole } from "@/lib/support";
import { BOOKING_SELECT, type BookingRow } from "@/lib/notify";

export default async function MyCalendarPage({ searchParams }: PageProps<"/me/calendar">) {
  const me = await requireTrainer();
  const { m, view } = await searchParams;
  const grid = monthGrid(m);
  // the address All trainings had at first
  if (view === "all") redirect(`/me/all-trainings?m=${grid.month}`);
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
  // the days they co-facilitate, shadow or are a backup for: shown, never opened (the ticket is the trainer's)
  const { data: helped } = me.trainer_id
    ? await db().from("bookings").select(BOOKING_SELECT).or(onDayFilter(me.trainer_id)).in("status", ["needs_trainer", "awaiting_trainer", "confirmed"]).gte("date", grid.from).lte("date", grid.to).order("start_time")
    : { data: [] };
  // B2C sessions they co-facilitate, shadow or are a backup for: shown with a label, never opened
  const { data: b2cHelped } = me.trainer_id
    ? await db().from("b2c_sessions").select(B2C_CARD_SELECT).or(onDayFilter(me.trainer_id)).in("status", ["needs_trainer", "awaiting_trainer", "confirmed"]).gte("date", grid.from).lte("date", grid.to).order("start_time")
    : { data: [] };
  const b2cWatch = (b2cHelped ?? []) as B2CCard[];
  const own = (data ?? []) as BookingRow[];
  // a backup who has no other role sees neither the program name nor the written location: they often name the client
  const backupOnly = new Set(((helped ?? []) as BookingRow[]).filter((b) => !supportRole(b, me.trainer_id)).map((b) => b.id));
  const watch = ((helped ?? []) as BookingRow[]).map((b) => (backupOnly.has(b.id) ? { ...b, location: b2bWhere(b) } : b));
  // day id -> what they do there
  const helping = new Map([...watch, ...b2cWatch].map((b) => [b.id, helpingLabel(b, me.trainer_id) as string]));
  return (
    <MonthCalendar
      grid={grid}
      toolbar={<TrainingsSwitch all={false} month={grid.month} />}
      bookings={[...own, ...watch].sort((a, b) => a.start_time.localeCompare(b.start_time))}
      href={(b) => (helping.has(b.id) ? null : `/me/bookings/${b.id}`)}
      helping={helping}
      people={await supportNames([...own, ...watch, ...b2cWatch])}
      title={(b) => (backupOnly.has(b.id) ? "B2B training" : trainerTitle(b))}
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
