import "server-only";
import { searchTrainers } from "./search";
import { db } from "./supabase";
import { hoursOverlap, slotsFor } from "./format";
import { canCofacilitate, canShadow, helpers, type SupportCols } from "./phase";
import { saidFits, type SaidRow } from "./all-trainings";
import type { DayStanding } from "./standing";
import { getTrainerProfiles } from "./scoring";
import { availabilityAnswer, trainerDayStatus, type CheckDay, type TrainerDayStatus } from "./availability-check";

// No auth checks here, so never export these from a "use server" file.

// The trainers who said they can take a day: active and free in every slot the time touches.
// For now matching is on time availability only (no industry, audience, function or skill). Growth's yes/no
// check uses this rule. Training Excellence can also assign a trainer who hasn't marked the slot (never a booked one).
export async function assignableTrainers(d: CheckDay, excludeBookingId?: string) {
  const r = await searchTrainers({ date: d.date, start: d.start, end: d.end, audienceId: "", functionId: "", industryId: "", skillIds: [], excludeBookingId });
  return r.matches;
}

// Yes or no per day (and whether one trainer could take them all). No names, scores or counts leave the server.
export async function availabilityFor(days: CheckDay[]) {
  const lists = await Promise.all(days.map((d) => assignableTrainers(d)));
  return availabilityAnswer(lists.map((l) => l.map((t) => t.id)));
}

// Every active trainer, and for each day whether they are free, booked or unavailable, whether they said they're
// available for that very day (training_availability), and where they are if booked. `id` is a booking or a B2C session.
// Locks held by the day itself don't count (a day being reassigned doesn't block its own trainer).
export async function trainerStatusesFor(days: { id: string; date: string; start: string; end: string }[]) {
  const dates = [...new Set(days.map((d) => d.date))];
  const none = Promise.resolve({ data: [] });
  const [profiles, { data: avail }, { data: locks }, { data: b2c }, { data: saidRows }] = await Promise.all([
    getTrainerProfiles(),
    dates.length ? db().from("availability").select("trainer_id, date, slot").in("date", dates) : none,
    dates.length ? db().from("booking_locks").select("trainer_id, date, slot, booking_id, bookings(program_name, day_number, start_time, end_time)").in("date", dates) : none,
    dates.length ? db().from("b2c_sessions").select("id, program, cohort, session, date, start_time, end_time, trainer_id, cofacilitator_id, shadower_ids").in("date", dates).neq("status", "cancelled") : none,
    dates.length ? db().from("training_availability").select("session_id, trainer_id, date, start_time, end_time").in("session_id", days.map((d) => d.id)) : none,
  ]);
  const key = (t: string, d: string) => `${t}|${d}`;
  const free = new Map<string, Set<string>>();
  for (const a of (avail ?? []) as { trainer_id: string; date: string; slot: string }[]) {
    const k = key(a.trainer_id, a.date);
    if (!free.has(k)) free.set(k, new Set());
    free.get(k)!.add(a.slot);
  }
  const trainers = profiles
    .filter((t) => t.active)
    .map((t) => ({ id: t.id, full_name: t.full_name, tier: t.tier ? { name: t.tier.name, color: t.tier.color } : null, total: t.total, phase: t.phase, canSupport: { cofacilitator: canCofacilitate(t), shadower: canShadow(t) } }));
  type Lock = { trainer_id: string; date: string; slot: string; booking_id: string; bookings: { program_name: string; day_number: number; start_time: string; end_time: string } | null };
  type Session = { id: string; program: string; cohort: string; session: string; date: string; start_time: string; end_time: string; trainer_id: string | null } & SupportCols;
  return {
    trainers,
    days: days.map((d) => {
      const slots = slotsFor(d.start, d.end);
      const booked = new Map<string, Set<string>>();
      const on: Record<string, string> = {};
      const take = (who: string, slot: string, what: string) => {
        if (!booked.has(who)) booked.set(who, new Set());
        booked.get(who)!.add(slot);
        on[who] ??= what;
      };
      // only trainings whose hours overlap this day's time keep a trainer busy
      for (const l of (locks ?? []) as unknown as Lock[]) {
        if (l.date !== d.date || l.booking_id === d.id || !slots.includes(l.slot as (typeof slots)[number]) || !hoursOverlap(d.start, d.end, l.bookings)) continue;
        take(l.trainer_id, l.slot, l.bookings ? `${l.bookings.program_name} — Day ${l.bookings.day_number}` : "another training");
      }
      for (const s of (b2c ?? []) as Session[]) {
        if (s.date !== d.date || s.id === d.id || !hoursOverlap(d.start, d.end, s)) continue;
        for (const who of [s.trainer_id, ...helpers(s)]) if (who && slots.length) take(who, slots[0], `${s.program} ${s.cohort} - ${s.session}`);
      }
      const status: Record<string, TrainerDayStatus> = {};
      for (const t of trainers) status[t.id] = trainerDayStatus(slots, free.get(key(t.id, d.date)), booked.get(t.id));
      const said = ((saidRows ?? []) as SaidRow[]).filter((r) => r.session_id === d.id && saidFits(r, { date: d.date, start_time: d.start, end_time: d.end })).map((r) => r.trainer_id);
      return { id: d.id, slots, status, said, on } satisfies DayStanding & { id: string; slots: string[] };
    }),
  };
}
