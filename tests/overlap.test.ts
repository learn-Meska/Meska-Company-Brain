import { describe, expect, it } from "vitest";
import { hoursOverlap } from "../src/lib/format";
import { teamAddsAudio } from "../src/lib/files";

const day = (start_time: string, end_time: string) => ({ start_time, end_time });

describe("a trainer is busy only where the hours overlap (hoursOverlap)", () => {
  it("allows two trainings in the same slot that don't overlap", () => {
    expect(hoursOverlap("16:00", "18:00", day("10:00:00", "15:00:00"))).toBe(false);
    expect(hoursOverlap("15:00", "17:00", day("10:00:00", "15:00:00"))).toBe(false); // back to back
    expect(hoursOverlap("18:00", "23:00", day("09:00:00", "17:00:00"))).toBe(false); // morning and evening
  });
  it("refuses overlapping hours", () => {
    expect(hoursOverlap("14:00", "17:00", day("10:00:00", "15:00:00"))).toBe(true);
    expect(hoursOverlap("09:00", "17:00", day("12:00:00", "13:00:00"))).toBe(true); // inside
    expect(hoursOverlap("10:00", "15:00", day("10:00:00", "15:00:00"))).toBe(true); // same time
  });
  it("counts a lock with unknown times as busy", () => {
    expect(hoursOverlap("16:00", "18:00", null)).toBe(true);
  });
});

describe("the team adds session audio to any live day (teamAddsAudio)", () => {
  it("past or upcoming, with or without a confirmed trainer", () => {
    for (const status of ["needs_trainer", "pending_approval", "awaiting_trainer", "confirmed"]) expect(teamAddsAudio({ status })).toBe(true);
  });
  it("never to cancelled, declined or rejected days", () => {
    for (const status of ["cancelled", "declined", "rejected"]) expect(teamAddsAudio({ status })).toBe(false);
  });
});
