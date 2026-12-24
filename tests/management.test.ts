import { describe, expect, it } from "vitest";
import type { FinanceStatusRow } from "@/lib/finance-status";
import { isOnboarding, monthNumbers, previousMonth, revenueBy, supportDays, trainerLoad, type WorkDay } from "@/lib/management";
import { readSummary } from "@/lib/session-summary";

const day = (o: Partial<WorkDay>): WorkDay => ({ kind: "b2b", id: "1", name: "AI", date: "2026-12-10", start: "09:00:00", end: "14:30:00", status: "confirmed", trainerId: "t1", trainerName: "Sara", ...o });
const days = [day({}), day({ kind: "b2c", id: "1", date: "2026-12-28", start: "17:00:00", end: "20:00:00" }), day({ id: "3", status: "cancelled" }), day({ id: "4", name: "QA test" }), day({ id: "5", trainerId: null, trainerName: " Omar " }), day({ id: "6", date: "2026-11-30" })];
const scores = [{ kind: "b2b" as const, sessionId: "1", recommend: 10 }, { kind: "b2c" as const, sessionId: "1", recommend: 6 }, { kind: "b2b" as const, sessionId: "6", recommend: 1 }, { kind: "b2b" as const, sessionId: "1", recommend: null }];
const row = (o: Partial<FinanceStatusRow>): FinanceStatusRow => ({ month: "2026-12", corporate: "A", rate: 1, days: 2, total: 200, category: "Banking", status: "collected", pendingBy: "", note: "", updated: "", growth: "Ali", start: null, end: null, ...o });

describe("the month's numbers", () => {
  it("counts live sessions, revenue and feedback of that month only", () => {
    expect(monthNumbers("2026-12", "2026-12-24", days, scores, [row({}), row({ status: "partial", days: 3, total: 300 }), row({ month: "2026-11", total: 9 })])).toEqual({ b2b: 2, b2c: 1, delivered: 2, revenue: 500, sheetDays: 5, rate: 100, collected: 200, responses: 2, score: 8, nps: 0 });
  });
  it("has no revenue for a month with no tab", () => expect(monthNumbers("2026-10", "2026-12-24", days, scores, [])).toMatchObject({ revenue: null, rate: null, score: null, nps: null }));
  it("never counts an onboarding session", () => {
    const more = [...days, day({ kind: "b2c", id: "20", title: "Onboarding" }), day({ kind: "b2c", id: "21", name: "Wave 20 on-boarding call", shadowers: ["t2"] })];
    const extra = [...scores, { kind: "b2c" as const, sessionId: "20", recommend: 0 }];
    expect(monthNumbers("2026-12", "2026-12-24", more, extra, [])).toEqual(monthNumbers("2026-12", "2026-12-24", days, scores, []));
    expect(trainerLoad("2026-12", more, extra)).toEqual(trainerLoad("2026-12", days, scores));
    expect(trainerLoad("2026-12", supportDays(more, "shadowers", new Map()), [])).toEqual([]);
    expect(isOnboarding("Session 1", null)).toBe(false);
  });
  it("goes back over the new year", () => expect(previousMonth("2027-01")).toBe("2026-12"));
  it("lists trainers by hours, with the month before", () =>
    expect(trainerLoad("2026-12", days, scores)).toEqual([
      { key: "t1", name: "Sara", b2b: 1, b2c: 1, hours: 8.5, before: 1, responses: 2, score: 8 },
      { key: "name:omar", name: " Omar ", b2b: 1, b2c: 0, hours: 5.5, before: 0, responses: 0, score: null },
    ]));
  it("lists the people beside the trainer by role", () => {
    const names = new Map([["t2", "Ziad"], ["t3", "Alaa"]]);
    const team = [day({ shadowers: ["t2", "t3", "t2"], cofacilitators: ["t3"] }), day({ id: "7", kind: "b2c", shadowers: ["t2"] }), day({ id: "8", status: "cancelled", shadowers: ["t2"] }), day({ id: "9", date: "2026-11-02", shadowers: ["t3"], backups: ["gone"] })];
    const load = (role: "cofacilitators" | "shadowers" | "backups", month = "2026-12") => trainerLoad(month, supportDays(team, role, names), []).map((l) => [l.name, l.b2b, l.b2c, l.hours, l.before]);
    expect(load("shadowers")).toEqual([["Ziad", 1, 1, 11, 0], ["Alaa", 1, 0, 5.5, 1]]);
    expect(load("cofacilitators")).toEqual([["Alaa", 1, 0, 5.5, 0]]);
    expect(load("backups")).toEqual([]);
    expect(load("backups", "2026-11")).toEqual([["Removed trainer", 1, 0, 5.5, 0]]);
  });
  it("splits revenue", () => expect(revenueBy([row({}), row({ growth: "" }), row({ total: 50 })], (r) => r.growth)).toEqual([{ label: "Ali", days: 4, total: 250 }, { label: "Not set", days: 2, total: 200 }]));
});

describe("a session's summary", () => {
  it("keeps only clean lines", () => expect(readSummary({ covered: [" a  b ", 3, ""], questions: "x" })).toEqual({ covered: ["a b"], questions: [], improve: [] }));
  it("is nothing without what was covered", () => { expect(readSummary({ questions: ["q"] })).toBeNull(); expect(readSummary(null)).toBeNull(); });
});
