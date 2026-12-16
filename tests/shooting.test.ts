import { describe, expect, it } from "vitest";
import { booksShooting, shootingChanges, shootingProblem, shootingTitle, type ShootingSnapshot } from "../src/lib/shooting";

const day: ShootingSnapshot = {
  date: "2026-12-14",
  start_time: "16:00:00",
  end_time: "21:00:00",
  location: "Client office",
  status: "confirmed",
  format: null,
  title: "EG Bank",
  cohort: null,
  session: null,
  day_number: "4",
};

describe("who books shootings", () => {
  it("company admins in the Admin view (and previewing Growth), and only the Growth logins it was ticked for", () => {
    expect(booksShooting({ id: "a", role: "admin", real_role: "admin" })).toBe(true);
    expect(booksShooting({ id: "a", role: "approver", real_role: "admin" })).toBe(false);
    expect(booksShooting({ id: "a", role: "operations", real_role: "admin" })).toBe(false);
    expect(booksShooting({ id: "a", role: "growth", real_role: "admin" })).toBe(true);
    expect(booksShooting({ id: "o", role: "operations", real_role: "operations", permissions: ["growth.shooting"] })).toBe(false);
    expect(booksShooting({ id: "z", role: "growth", real_role: "growth", permissions: ["growth.shooting"] })).toBe(true);
    // a Growth portal admin doesn't get it without the tick
    expect(booksShooting({ id: "y", role: "growth", real_role: "growth", team_admin_of: ["growth"], permissions: [] })).toBe(false);
    expect(booksShooting({ id: "t", role: "approver", real_role: "approver", team_admin_of: ["approver"], permissions: [] })).toBe(false);
    // the tick counts in the Growth view only
    expect(booksShooting({ id: "z", role: "content", real_role: "growth", permissions: ["growth.shooting"] })).toBe(false);
  });
});

describe("shootingProblem", () => {
  it("refuses cancelled and past days", () => {
    expect(shootingProblem({ date: "2026-12-15", status: "confirmed" }, "2026-12-14")).toBeNull();
    expect(shootingProblem({ date: "2026-12-14", status: "awaiting_trainer" }, "2026-12-14")).toBeNull();
    expect(shootingProblem({ date: "2026-12-13", status: "confirmed" }, "2026-12-14")).toMatch(/passed/);
    expect(shootingProblem({ date: "2026-12-20", status: "cancelled" }, "2026-12-14")).toMatch(/cancelled/);
  });
});

describe("shootingChanges", () => {
  it("lists the moved date (the EG Bank case)", () => {
    expect(shootingChanges("changed", day, { ...day, date: "2026-12-15" })).toEqual([["Date", "Monday, 14 December 2026", "Tuesday, 15 December 2026"]]);
  });
  it("lists time, location and format together", () => {
    const rows = shootingChanges("changed", { ...day, format: "offline" }, { ...day, start_time: "18:00:00", end_time: "23:00:00", location: "Online", format: "online" });
    expect(rows.map((r) => r[0])).toEqual(["Time", "Location", "Format"]);
    expect(rows[0][2]).toBe("6:00 PM – 11:00 PM");
  });
  it("says when the day is cancelled or removed", () => {
    expect(shootingChanges("changed", day, { ...day, status: "cancelled" })).toEqual([["Status", "Scheduled", "Cancelled"]]);
    expect(shootingChanges("deleted", day, null)).toEqual([["Day", "Monday, 14 December 2026", "Removed from the system"]]);
  });
  it("ignores a change the crew doesn't care about", () => {
    expect(shootingChanges("changed", day, { ...day, status: "awaiting_trainer" })).toEqual([]);
  });
});

describe("shootingTitle", () => {
  it("names B2B days and B2C sessions", () => {
    expect(shootingTitle("b2b", day)).toBe("EG Bank — Day 4");
    expect(shootingTitle("b2c", { ...day, title: "AI Copilot Diploma", cohort: "W19", session: "Session 2" })).toBe("AI Copilot Diploma W19 — Session 2");
  });
});
