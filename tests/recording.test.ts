import { describe, expect, it } from "vitest";
import { mayRecord, recordingName, recordingPath, recordingProblem, recordingWindow, resumesItself, validRecordingPath, wasAsleep } from "@/lib/recording";
import { isAudioPath } from "@/lib/files";

// 5 PM in Cairo in December is 3 PM UTC
const s = { date: "2026-12-22", start_time: "17:00:00", end_time: "18:00:00", trainer_id: "me", status: "confirmed" };
const t = (hm: string) => Date.parse(`2026-12-22T${hm}:00Z`);

describe("recording a session", () => {
  it("lets the assigned trainer and admins record, nobody else", () => {
    expect(mayRecord({ trainer_id: "me", admin: false }, "me")).toBe(true);
    expect(mayRecord({ trainer_id: null, admin: true }, "someone")).toBe(true);
    expect(mayRecord({ trainer_id: "me", admin: false }, "someone")).toBe(false);
    expect(mayRecord({ trainer_id: null, admin: false }, null)).toBe(false);
  });
  it("opens 10 minutes before the start, Cairo time", () => {
    expect(recordingWindow(s).opens).toBe(t("14:50"));
    expect(recordingProblem({ trainer_id: "me", admin: false }, s, t("14:49"))).toMatch(/10 minutes/);
    expect(recordingProblem({ trainer_id: "me", admin: false }, s, t("14:50"))).toBeNull();
  });
  it("still takes a part that arrives late", () => expect(recordingProblem({ trainer_id: "me", admin: false }, s, t("23:00"))).toBeNull());
  it("is only for the assigned trainer", () => {
    expect(recordingProblem({ trainer_id: "other", admin: false }, s, t("15:00"))).toMatch(/assigned/);
    expect(recordingProblem({ trainer_id: null, admin: false }, { ...s, trainer_id: null }, t("15:00"))).toMatch(/assigned/);
  });
  it("closes an hour after the end", () => expect(recordingWindow(s).closes).toBe(t("17:00")));
  it("doesn't wait for the trainer to confirm, but skips cancelled sessions", () => {
    expect(recordingProblem({ trainer_id: "me", admin: false }, { ...s, status: "awaiting_trainer" }, t("15:00"))).toBeNull();
    expect(recordingProblem({ trainer_id: "me", admin: false }, { ...s, status: "cancelled" }, t("15:00"))).toBeTruthy();
  });
  it("saves parts where session audio is looked for, and accepts only its own paths", () => {
    for (const kind of ["b2b", "b2c"] as const) {
      const p = recordingPath(kind, "abc", "webm", 123);
      expect(isAudioPath(p)).toBe(true);
      expect(validRecordingPath(kind, "abc", p)).toBe(true);
      expect(validRecordingPath(kind, "other", p)).toBe(false);
    }
    expect(validRecordingPath("b2b", "abc", "abc/../x/audio-1-recording.webm")).toBe(false);
    expect(validRecordingPath("b2b", "abc", "abc/audio-1-recording.html")).toBe(false);
  });
  it("names a part by its Cairo time", () => expect(recordingName(t("15:00"), t("15:15"), "webm")).toBe("Recording 5.00 PM - 5.15 PM.webm"));
  it("starts again by itself only until the session's end time", () => {
    const { ends } = recordingWindow(s);
    expect(ends).toBe(t("16:00"));
    expect(resumesItself(ends, t("15:59"))).toBe(true);
    expect(resumesItself(ends, t("16:00"))).toBe(false);
  });
  it("notices that the laptop slept", () => {
    expect(wasAsleep(0, 6_000)).toBe(false);
    expect(wasAsleep(0, 61_000)).toBe(true);
  });
});
