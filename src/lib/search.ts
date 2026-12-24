import "server-only";
import { db } from "./supabase";
import { hoursOverlap, slotsFor } from "./format";
import { getTrainerProfiles, type TrainerProfile } from "./scoring";

export type SearchInput = {
  date: string;
  start: string;
  end: string;
  audienceId: string;
  functionId: string;
  industryId: string;
  skillIds: string[];
  excludeBookingId?: string;
  // Training Excellence picks: also trainers who haven't marked the slot; only those already booked are left out
  anyAvailability?: boolean;
  // with anyAvailability: those already booked too, last and listed in bookedIds
  bookedToo?: boolean;
};

export type SearchResult = { matches: TrainerProfile[]; slots: string[]; unavailableCount: number; freeIds?: string[]; bookedIds?: string[] };

// Trainers who fit the profile filters and, when a date is given, are free in every slot the time touches.
export async function searchTrainers(q: SearchInput): Promise<SearchResult> {
  if (!q.date) return { matches: filterProfiles(await getTrainerProfiles(), q), slots: [], unavailableCount: 0 };
  const slots = slotsFor(q.start, q.end);
  if (!slots.length || q.end <= q.start) return { matches: [], slots, unavailableCount: 0 };

  const [{ data: avail }, { data: lockRows }] = await Promise.all([
    db().from("availability").select("trainer_id, slot").eq("date", q.date).in("slot", slots),
    db().from("booking_locks").select("trainer_id, slot, booking_id, bookings(start_time, end_time)").eq("date", q.date).in("slot", slots),
  ]);
  // only bookings whose hours overlap this time keep a trainer busy
  type Lock = { trainer_id: string; slot: string; booking_id: string; bookings: { start_time: string; end_time: string } | null };
  const locks = ((lockRows ?? []) as unknown as Lock[]).filter((l) => hoursOverlap(q.start, q.end, l.bookings));
  const free = new Map<string, Set<string>>();
  for (const a of (avail ?? []) as { trainer_id: string; slot: string }[]) {
    if (!free.has(a.trainer_id)) free.set(a.trainer_id, new Set());
    free.get(a.trainer_id)!.add(a.slot);
  }
  for (const l of locks) {
    // marked availability is per slot: an overlapping booking takes the whole slot it touches
    if (l.booking_id !== q.excludeBookingId) free.get(l.trainer_id)?.delete(l.slot);
  }
  const freeIds = [...free.entries()].filter(([, s]) => slots.every((x) => s.has(x))).map(([id]) => id);
  if (q.anyAvailability) {
    const booked = new Set(locks.filter((l) => l.booking_id !== q.excludeBookingId).map((l) => l.trainer_id));
    const profiles = await getTrainerProfiles();
    // marked themselves available first, then by score (filterProfiles sorts by score and the sort is stable)
    const matches = filterProfiles(profiles.filter((t) => q.bookedToo || !booked.has(t.id)), q).sort((a, b) => Number(booked.has(a.id)) - Number(booked.has(b.id)) || Number(freeIds.includes(b.id)) - Number(freeIds.includes(a.id)));
    return { matches, slots, unavailableCount: profiles.length - matches.length, freeIds, bookedIds: [...booked] };
  }
  const profiles = await getTrainerProfiles(freeIds);
  const matches = filterProfiles(profiles, q);
  return { matches, slots, unavailableCount: profiles.length - matches.length, freeIds };
}

function filterProfiles(profiles: TrainerProfile[], q: SearchInput) {
  const matches = profiles.filter((t) => {
    if (!t.active) return false;
    const skillSet = new Set(t.skills.map((s) => s.id));
    const tags = new Set(t.lookups.map((l) => l.id));
    if (!q.skillIds.every((s) => skillSet.has(s))) return false;
    for (const id of [q.audienceId, q.functionId, q.industryId]) if (id && !tags.has(id)) return false;
    // A tier with no audience rules may train anyone.
    if (q.audienceId && t.tier && t.tier.audience_ids.length && !t.tier.audience_ids.includes(q.audienceId)) return false;
    return true;
  });
  return matches.sort((a, b) => b.total - a.total);
}
