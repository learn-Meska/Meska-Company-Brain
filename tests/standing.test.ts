import { describe, expect, it } from "vitest";
import { byAvailableDays, byStanding, daysNote, standingNote, type DayStanding } from "@/lib/standing";

const people = ["Zed", "Adam", "Mona", "Bassem"].map((n) => ({ id: n.toLowerCase(), full_name: n }));
const day: DayStanding = { status: { zed: "unavailable", adam: "booked", mona: "free", bassem: "unavailable" }, said: ["zed"], on: { adam: "AI in HR — Day 2" } };

describe("the order of the trainer lists", () => {
  it("said available for this training, then available, then not, then already booked, and nobody is left out", () => {
    expect([...people].sort(byStanding(day)).map((p) => p.id)).toEqual(["zed", "mona", "bassem", "adam"]);
  });
  it("goes by name inside a group", () => {
    const same: DayStanding = { status: {}, said: [], on: {} };
    expect([...people].sort(byStanding(same)).map((p) => p.id)).toEqual(["adam", "bassem", "mona", "zed"]);
  });
  it("puts first whoever is available on the most days", () => {
    const other: DayStanding = { status: { mona: "free", adam: "free" }, said: [], on: {} };
    expect([...people].sort(byAvailableDays([day, other])).map((p) => p.id)).toEqual(["mona", "adam", "zed", "bassem"]);
    expect(daysNote([day, other], "mona")).toBe("✓ available on every day");
    expect(daysNote([day, other], "adam")).toBe("available on 1 of 2 days");
    expect(daysNote([day, other], "bassem")).toBe("not available");
  });
});

describe("what is written next to a name", () => {
  it("says available or not, and why", () => {
    expect(standingNote(day, "zed")).toBe("✓ available for this training");
    expect(standingNote(day, "mona")).toBe("✓ available");
    expect(standingNote(day, "bassem")).toBe("not available");
    expect(standingNote(day, "adam")).toBe("not available, on AI in HR — Day 2 at this time");
    expect(standingNote(day, "new-trainer")).toBe("not available");
  });
  it("still names the other training of someone who said they are available", () => {
    expect(standingNote({ ...day, said: ["adam"] }, "adam")).toBe("✓ available for this training, also on AI in HR — Day 2 at this time");
  });
});
