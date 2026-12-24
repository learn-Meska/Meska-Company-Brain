// The order and wording of every list Training Excellence picks a trainer from (trainer, co-facilitator, shadower,
// backup). Nobody is left out: it only says who is available and puts them first. Pure, tested in tests/standing.test.ts.
import type { TrainerDayStatus } from "./availability-check";

export type DayStanding = {
  status: Record<string, TrainerDayStatus>;
  // trainers who pressed "I am available for this" on this very day or session
  said: string[];
  // trainer id -> the other training they are on at this time
  on: Record<string, string>;
};

export const isAvailable = (d: DayStanding, id: string) => d.said.includes(id) || d.status[id] === "free";
const ORDER: Record<TrainerDayStatus, number> = { free: 1, unavailable: 2, booked: 3 };
export const standingRank = (d: DayStanding, id: string) => (d.said.includes(id) ? 0 : ORDER[d.status[id] ?? "unavailable"]);

export function standingNote(d: DayStanding, id: string): string {
  const on = d.on[id] ? `on ${d.on[id]} at this time` : "";
  if (d.said.includes(id)) return `✓ available for this training${on ? `, also ${on}` : ""}`;
  if (d.status[id] === "free") return "✓ available";
  if (d.status[id] === "booked") return `not available, ${on || "booked at this time"}`;
  return "not available";
}

type Person = { id: string; full_name: string };
export const byStanding = (d: DayStanding) => (a: Person, b: Person) => standingRank(d, a.id) - standingRank(d, b.id) || a.full_name.localeCompare(b.full_name);

// Several days at once: available on the most days first.
export const availableDays = (days: DayStanding[], id: string) => days.filter((d) => isAvailable(d, id)).length;
export const byAvailableDays = (days: DayStanding[]) => (a: Person, b: Person) => availableDays(days, b.id) - availableDays(days, a.id) || a.full_name.localeCompare(b.full_name);
export function daysNote(days: DayStanding[], id: string): string {
  const n = availableDays(days, id);
  return n === days.length ? "✓ available on every day" : n ? `available on ${n} of ${days.length} days` : "not available";
}
