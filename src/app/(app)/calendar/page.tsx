import { siteUrl } from "@/lib/email";
import { B2C_CARD_SELECT, MonthCalendar, monthGrid, type B2CCard } from "@/components/month-calendar";
import { ParamSelect } from "@/components/calendar-filters";
import { redirect } from "next/navigation";
import { can, requireUser } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { b2cHref } from "@/lib/b2c-ticket";
import { BOOKING_SELECT, type BookingRow } from "@/lib/notify";
import { isUuid, todayISO } from "@/lib/format";
import { onDayFilter } from "@/lib/support";
import { growthOwnerIds } from "@/lib/team-people";
import { calendarHref, seesCalendar } from "@/lib/team-access";
import { isSegment, SEGMENT_LABEL, SEGMENTS, segmentOf, type Segment } from "@/lib/segment";

export default async function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  const me = await requireUser();
  if (!seesCalendar(me)) redirect("/");
  const { m, trainer, segment } = await searchParams;
  const seg: Segment | "" = isSegment(segment) ? segment : "";
  const grid = monthGrid(m);
  let q = db()
    .from("bookings")
    .select(BOOKING_SELECT)
    .in("status", ["needs_trainer", "pending_approval", "awaiting_trainer", "confirmed"])
    .gte("date", grid.from)
    .lte("date", grid.to)
    .order("start_time");
  const picked = typeof trainer === "string" && isUuid(trainer) ? trainer : "";
  // the days they deliver, co-facilitate, shadow or are a backup for
  if (picked) q = q.or(`trainer_id.eq.${picked},${onDayFilter(picked)}`);
  // Everyone who gets here sees every training. Growth only opens the ones in its bookings list: its own, a team
  // leader's members', or all for the portal admin (null); Content opens content requests. The other cards are not links (calendarHref).
  const owners = await growthOwnerIds(me);
  // With one trainer picked, admins and booking managers see the days they marked available that still have a
  // free slot (today onwards). Growth only sees booked dates.
  const showFree = !!picked && can(me, "te.find");
  const from = [grid.from, todayISO()].sort()[1];
  const to = grid.to;
  const [{ data }, { data: trainers }, { data: avail }, { data: locks }, { data: shotDays }, { data: shotSessions }] = await Promise.all([
    q,
    db().from("trainers").select("id, full_name").order("full_name"),
    showFree ? db().from("availability").select("date, slot").eq("trainer_id", picked).gte("date", from).lte("date", to) : Promise.resolve({ data: [] }),
    showFree ? db().from("booking_locks").select("date, slot").eq("trainer_id", picked).gte("date", from).lte("date", to) : Promise.resolve({ data: [] }),
    // days with a video shooting booked get a badge
    db().from("bookings").select("id").not("shooting_booked_at", "is", null).gte("date", grid.from).lte("date", grid.to),
    db().from("b2c_sessions").select("id").not("shooting_booked_at", "is", null).gte("date", grid.from).lte("date", grid.to),
  ]);
  const shooting = new Set([...((shotDays ?? []) as { id: string }[]), ...((shotSessions ?? []) as { id: string }[])].map((r) => r.id));
  // Each training's deal segment (B2B for every deal Growth sends; B2C comes later), for the label and filter.
  const rows = (data ?? []) as BookingRow[];
  const dealIds = [...new Set(rows.map((b) => b.deal_id).filter((id): id is string => !!id))];
  const { data: deals } = dealIds.length ? await db().from("deals").select("id, segment").in("id", dealIds) : { data: [] };
  const segmentOfDeal = new Map(((deals ?? []) as { id: string; segment: string | null }[]).map((d) => [d.id, d.segment]));
  const segmentFor = (b: BookingRow) => segmentOf(b.deal_id ? segmentOfDeal.get(b.deal_id) : null);
  const shown = seg ? rows.filter((b) => segmentFor(b) === seg) : rows;
  // B2C sessions uploaded by admins on /admin/b2c.
  let sessions: B2CCard[] = [];
  if (seg !== "b2b") {
    let sq = db().from("b2c_sessions").select(B2C_CARD_SELECT).gte("date", grid.from).lte("date", grid.to).neq("status", "cancelled").order("start_time");
    if (picked) sq = sq.or(`trainer_id.eq.${picked},${onDayFilter(picked)}`);
    const { data: b2c, error: b2cErr } = await sq;
    if (b2cErr) console.error("[calendar] b2c_sessions", b2cErr.message);
    sessions = (b2c ?? []) as B2CCard[];
  }
  const taken = new Set(((locks ?? []) as { date: string; slot: string }[]).map((l) => `${l.date}|${l.slot}`));
  const available = new Map<string, string[]>();
  for (const a of (avail ?? []) as { date: string; slot: string }[]) {
    if (!taken.has(`${a.date}|${a.slot}`)) available.set(a.date, [...(available.get(a.date) ?? []), a.slot].sort().reverse());
  }
  const trainerOptions = (trainers ?? []) as { id: string; full_name: string }[];
  // the filters kept when the month, trainer or deal type changes
  const params: Record<string, string> = { m: grid.month, ...(picked ? { trainer: picked } : {}), ...(seg ? { segment: seg } : {}) };
  const qs = (mo: string) => `/calendar?m=${mo}${picked ? `&trainer=${encodeURIComponent(picked)}` : ""}${seg ? `&segment=${seg}` : ""}`;
  return (
    <MonthCalendar
      grid={grid}
      bookings={shown}
      tag={(b) => SEGMENT_LABEL[segmentFor(b)]}
      href={(b) => calendarHref(me, b, owners)}
      title={(b) => `${b.program_name} - Day ${b.day_number}`}
      qs={qs}
      available={showFree ? available : undefined}
      path="/calendar"
      params={params}
      people={new Map(trainerOptions.map((t) => [t.id, t.full_name]))}
      sessionHref={(x) => b2cHref(me, x)}
      sessions={sessions}
      shooting={shooting}
      siteUrl={siteUrl()}
      b2cQr={can(me, "te.dashboard")}
      notice={seg && !shown.length && !sessions.length ? `No ${SEGMENT_LABEL[seg]} trainings in ${grid.first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}.` : undefined}
      toolbar={
        <>
          <ParamSelect
            path="/calendar"
            params={params}
            name="trainer"
            value={picked}
            label="Trainer"
            options={[{ value: "", label: "All trainers" }, ...trainerOptions.map((t) => ({ value: t.id, label: t.full_name }))]}
          />
          <ParamSelect
            path="/calendar"
            params={params}
            name="segment"
            value={seg}
            label="Deal type"
            className="w-36"
            options={[{ value: "", label: "B2B and B2C" }, ...SEGMENTS.map((s) => ({ value: s, label: SEGMENT_LABEL[s] }))]}
          />
        </>
      }
    />
  );
}
