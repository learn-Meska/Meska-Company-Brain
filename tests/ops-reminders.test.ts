import { describe, expect, it } from "vitest";
import { audioWindow, isOpsHour, missingAudioEmail, unassignedEmail, type OpsItem } from "../src/lib/ops-reminders";

const item = (o: Partial<OpsItem>): OpsItem => ({ kind: "b2b", id: "b1", date: "2026-12-20", start: "09:00", end: "17:00", title: "Claude for Business — Day 1", client: "EG Bank", trainer: null, ...o });

describe("daily operations reminders", () => {
  it("sends only in the 11 o'clock hour, Cairo time", () => {
    expect(isOpsHour("11:00")).toBe(true);
    expect(isOpsHour("11:59")).toBe(true);
    expect(isOpsHour("10:00")).toBe(false);
    expect(isOpsHour("12:00")).toBe(false);
  });

  it("checks audio from N days ago up to yesterday", () => {
    expect(audioWindow("2026-12-15", 14)).toEqual({ from: "2026-12-01", to: "2026-12-14" });
    expect(audioWindow("2026-01-01", 1)).toEqual({ from: "2025-12-31", to: "2025-12-31" });
    expect(audioWindow("2026-12-15", 0)).toEqual({ from: "2026-12-14", to: "2026-12-14" });
  });

  it("lists sessions without a trainer, nearest first, linking B2B and B2C to their pages", () => {
    const e = unassignedEmail([item({ id: "late", date: "2026-12-28" }), item({ kind: "b2c", id: "s1", date: "2026-12-18", title: "AI Copilot W19 — Session 3", client: null })], "https://site");
    expect(e.subject).toBe("Reminder: 2 upcoming sessions have no trainer (nearest Fri 18 Dec)");
    expect(e.html).toContain("https://site/b2c/s1");
    expect(e.html).toContain("https://site/bookings/late");
    expect(e.html.indexOf("s1")).toBeLessThan(e.html.indexOf("late"));
    expect(e.html).toContain("Hello Mahmoud,");
  });

  it("lists past sessions without audio with their trainer, escaping names", () => {
    const e = missingAudioEmail([item({ date: "2026-12-14", trainer: "Amr <Fahmy>" })], "https://site", 14);
    expect(e.subject).toBe("Reminder: 1 past session has no audio for transcription");
    expect(e.html).toContain("Amr &lt;Fahmy&gt;");
    expect(e.html).toContain("last 14 days");
  });
});
