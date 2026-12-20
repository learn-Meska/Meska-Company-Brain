// The daily transcripts email: English, one card per training day, and a clear "nothing new" message.
import { describe, expect, it } from "vitest";
import { cleanNotes, transcriptsReport, type TranscribedDay } from "@/lib/transcripts-report";
import { isTranscriptPath } from "@/lib/files";

const day = (o: Partial<TranscribedDay> = {}): TranscribedDay => ({
  id: "9f41b6b2-2e4f-4cb5-b925-b2f60818edd4", client: "Aman Holding", program: "Advanced Tech", dayNumber: 3, date: "2026-12-03",
  trainer: "Sara", parts: 2, minutes: 66, replaced: false, ...o,
});
const site = "https://meska-trainers.vercel.app";

describe("transcriptsReport", () => {
  it("says when nothing new was recorded", () => {
    const r = transcriptsReport([], { today: "2026-12-09", site });
    expect(r.subject).toBe("Session transcripts – Wed, 9 Dec 2026: no new recordings");
    expect(r.html).toContain("No new session recordings today");
    expect(r.html).toContain(`${site}/transcripts?month=2026-12`);
  });

  it("lists each transcribed day with its link, and escapes notes", () => {
    const r = transcriptsReport([day({ replaced: true, note: "MCP & agents <demo>" }), day({ id: "x", client: "EBI", dayNumber: 1, date: "2026-12-01", parts: 1 })], { today: "2026-12-08", site });
    expect(r.subject).toBe("Session transcripts – Tue, 8 Dec 2026: 2 training days transcribed");
    expect(r.html.indexOf("EBI — Day 1")).toBeLessThan(r.html.indexOf("Aman Holding — Day 3"));
    expect(r.html).toContain("Replaces the earlier transcript");
    expect(r.html).toContain("1 recording ·");
    expect(r.html).toContain("MCP &amp; agents &lt;demo&gt;");
    expect(r.html).toContain(`${site}/bookings/9f41b6b2-2e4f-4cb5-b925-b2f60818edd4`);
  });
});

it("counts and links B2C sessions on their own", () => {
  const s = day({ id: "s1", b2cSession: "Session 3", client: "AI Copilot Diploma O13", program: "AI Copilot Diploma" });
  const r = transcriptsReport([day(), s], { today: "2026-12-21", site });
  expect(r.subject).toContain("1 training day and 1 B2C session transcribed");
  expect(r.html).toContain("AI Copilot Diploma O13 — Session 3");
  expect(r.html).toContain(`${site}/b2c/s1`);
  expect(transcriptsReport([s], { today: "2026-12-21", site }).subject).toContain(": 1 B2C session transcribed");
});

describe("cleanNotes", () => {
  it("keeps one-line notes for known days only", () => {
    expect(cleanNotes({ a: "  line\none ", b: "other", c: 5 }, ["a", "c"])).toEqual({ a: "line one" });
    expect(cleanNotes("nope", ["a"])).toEqual({});
  });
});

describe("isTranscriptPath", () => {
  it("matches only the job's transcript PDFs", () => {
    expect(isTranscriptPath("b1/brief-1796750000000-transcript-b1.pdf")).toBe(true);
    expect(isTranscriptPath("b2c/s1/brief-1796750000000-transcript-s1.pdf")).toBe(true);
    expect(isTranscriptPath("b1/brief-1796750000000-notes.pdf")).toBe(false);
    expect(isTranscriptPath("b1/audio-1796750000000-session.m4a")).toBe(false);
  });
});
