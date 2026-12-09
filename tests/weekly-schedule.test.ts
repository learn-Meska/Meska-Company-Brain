// The Thursday email to each trainer: next Friday to Thursday, sorted, with what to confirm.
import { describe, expect, it } from "vitest";
import { nextWeek, weeklySchedule, type ScheduleItem } from "@/lib/weekly-schedule";

const item = (o: Partial<ScheduleItem> = {}): ScheduleItem => ({
  kind: "b2b", date: "2026-12-14", start: "09:00:00", end: "17:00:00", title: "Advanced Tech — Day 1", client: "Aman Holding",
  where: "Smart Village", role: "trainer", status: "confirmed", ...o,
});
const site = "https://meska-trainers.vercel.app";

describe("nextWeek", () => {
  it("covers Friday to Thursday after a Thursday", () => expect(nextWeek("2026-12-10")).toEqual({ from: "2026-12-11", to: "2026-12-17" }));
  it("always starts on the next Friday", () => {
    expect(nextWeek("2026-12-11")).toEqual({ from: "2026-12-18", to: "2026-12-24" });
    expect(nextWeek("2026-12-09")).toEqual({ from: "2026-12-11", to: "2026-12-17" });
  });
});

describe("weeklySchedule", () => {
  const week = { from: "2026-12-11", to: "2026-12-17" };
  it("lists sessions by date and says what is waiting for confirmation", () => {
    const r = weeklySchedule("Hesham Nabil", [item({ date: "2026-12-16", title: "Later <b>" }), item({ status: "awaiting_trainer" }), item({ kind: "b2c", date: "2026-12-12", title: "AI Copilot W16 — Session 3", client: null, where: "Online" })], week, site);
    expect(r.subject).toBe("Your trainings next week (Fri 11 Dec – Thu 17 Dec): 3 sessions, 1 to confirm");
    expect(r.html).toContain("Dear Hesham,");
    expect(r.html.indexOf("AI Copilot W16")).toBeLessThan(r.html.indexOf("Advanced Tech"));
    expect(r.html.indexOf("Advanced Tech")).toBeLessThan(r.html.indexOf("Later &lt;b&gt;"));
    expect(r.html).toContain("Please confirm");
    expect(r.html).toContain(`${site}/me/calendar`);
  });
  it("never shows the client to a co-facilitator or shadower", () => {
    const r = weeklySchedule("Sara Ali", [item({ role: "shadower", client: undefined, with: ["Trainer: Hesham Nabil"] })], week, site);
    expect(r.subject).toBe("Your trainings next week (Fri 11 Dec – Thu 17 Dec): 1 session");
    expect(r.html).not.toContain("Aman Holding");
    expect(r.html).toContain("Trainer: Hesham Nabil");
    expect(r.html).toContain("your role: Shadower");
  });
});
