// The numbers on /management: one month of trainings, revenue, feedback and trainer load. Pure, tested in tests/management.test.ts.
import { sum, type FinanceStatusRow } from "./finance-status";
import { nps } from "./survey";

export type WorkDay = { kind: "b2b" | "b2c"; id: string; name: string; title?: string | null; date: string; start: string; end: string; status: string; trainerId: string | null; trainerName: string | null; cofacilitators?: string[]; shadowers?: string[]; backups?: string[] };
export type Score = { kind: "b2b" | "b2c"; sessionId: string; recommend: number | null };

const DEAD = ["cancelled", "rejected"];
export const isTest = (s: string | null) => /^\s*QA([^a-z]|$)/i.test(s ?? "");
// An onboarding session is not a training day: anything with the word in its title is left out of every number here.
export const isOnboarding = (...titles: (string | null | undefined)[]) => titles.some((t) => /on[\s-]?boarding/i.test(t ?? ""));
export const liveDays = (days: WorkDay[]) => days.filter((d) => !DEAD.includes(d.status) && !isTest(d.name) && !isOnboarding(d.name, d.title));
const hours = (d: WorkDay) => {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return Math.max(0, m(d.end) - m(d.start)) / 60;
};
export const average = (scores: number[]) => (scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null);
export const previousMonth = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);

export type MonthNumbers = {
  b2b: number; b2c: number; delivered: number; // days on the calendar this month, and how many are already past
  revenue: number | null; sheetDays: number; rate: number | null; collected: number; // null when the sheet has no tab for the month
  responses: number; score: number | null; nps: number | null;
};
export function monthNumbers(month: string, today: string, days: WorkDay[], scores: Score[], sheet: FinanceStatusRow[]): MonthNumbers {
  const mine = liveDays(days).filter((d) => d.date.startsWith(month));
  const ids = new Set(mine.map((d) => `${d.kind}:${d.id}`));
  const given = scores.flatMap((s) => (s.recommend != null && ids.has(`${s.kind}:${s.sessionId}`) ? [s.recommend] : []));
  const rows = sheet.filter((r) => r.month === month);
  const revenue = rows.length ? sum(rows) : null;
  const sheetDays = rows.reduce((n, r) => n + r.days, 0);
  return {
    b2b: mine.filter((d) => d.kind === "b2b").length,
    b2c: mine.filter((d) => d.kind === "b2c").length,
    delivered: mine.filter((d) => d.date < today).length,
    revenue, sheetDays, rate: revenue != null && sheetDays ? revenue / sheetDays : null, collected: sum(rows.filter((r) => r.status === "collected")),
    responses: given.length, score: average(given), nps: nps(given),
  };
}

export type Load = { key: string; name: string; b2b: number; b2c: number; hours: number; before: number; responses: number; score: number | null };
// Every trainer with a session this month, busiest first; `before` = their sessions the month before.
export function trainerLoad(month: string, days: WorkDay[], scores: Score[]): Load[] {
  const key = (d: WorkDay) => d.trainerId ?? (d.trainerName ? `name:${d.trainerName.trim().toLowerCase()}` : null);
  const live = liveDays(days).filter((d) => key(d));
  const prev = previousMonth(month);
  const by = new Map<string, WorkDay[]>();
  for (const d of live.filter((x) => x.date.startsWith(month))) by.set(key(d)!, [...(by.get(key(d)!) ?? []), d]);
  return [...by.entries()]
    .map(([k, list]) => {
      const ids = new Set(list.map((d) => `${d.kind}:${d.id}`));
      const given = scores.flatMap((s) => (s.recommend != null && ids.has(`${s.kind}:${s.sessionId}`) ? [s.recommend] : []));
      return {
        key: k, name: list[0].trainerName ?? "—", b2b: list.filter((d) => d.kind === "b2b").length, b2c: list.filter((d) => d.kind === "b2c").length,
        hours: list.reduce((n, d) => n + hours(d), 0), before: live.filter((d) => key(d) === k && d.date.startsWith(prev)).length, responses: given.length, score: average(given),
      };
    })
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
}

// The same days as seen by the people beside the trainer: one entry per person, for trainerLoad.
export const supportDays = (days: WorkDay[], role: "cofacilitators" | "shadowers" | "backups", names: Map<string, string>): WorkDay[] =>
  days.flatMap((d) => [...new Set(d[role] ?? [])].map((id) => ({ ...d, trainerId: id, trainerName: names.get(id) ?? "Removed trainer" })));

export function revenueBy(rows: FinanceStatusRow[], of: (r: FinanceStatusRow) => string) {
  const by = new Map<string, { label: string; days: number; total: number }>();
  for (const r of rows) {
    const label = of(r) || "Not set";
    const g = by.get(label) ?? { label, days: 0, total: 0 };
    by.set(label, { label, days: g.days + r.days, total: g.total + r.total });
  }
  return [...by.values()].sort((a, b) => b.total - a.total);
}
