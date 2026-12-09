// The Operations Coordinator changes only the location and Zoom link of upcoming days.
import { describe, expect, it } from "vitest";
import { cleanMeetingLink, editsLocation, readWhere, sameWhere, whereEditable } from "@/lib/location-edit";

const u = (permissions: string[], o = {}) => ({ id: "u", role: "approver", real_role: "approver", permissions, ...o });

describe("location & Zoom link", () => {
  it("who may change it", () => {
    expect(editsLocation(u(["te.location"]))).toBe(true);
    expect(editsLocation(u(["te.edit"]))).toBe(true);
    expect(editsLocation(u(["te.dashboard", "te.find"]))).toBe(false);
    expect(editsLocation(u(["te.location"], { role: "growth" }))).toBe(false);
  });
  it("accepts https meeting links only", () => {
    expect(cleanMeetingLink(" https://us02web.zoom.us/j/123?pwd=x ")).toEqual({ link: "https://us02web.zoom.us/j/123?pwd=x" });
    expect(cleanMeetingLink("")).toEqual({ link: null });
    expect(cleanMeetingLink("javascript:alert(1)")).toHaveProperty("error");
    expect(cleanMeetingLink("http://zoom.us/j/1")).toHaveProperty("error");
    expect(cleanMeetingLink("zoom.us/j/1")).toHaveProperty("error");
  });
  it("tidies the location and spots no change", () => {
    const w = readWhere("  eSpaces,   Tagamoa ", "");
    expect(w).toEqual({ location: "eSpaces, Tagamoa", meeting_link: null });
    expect(sameWhere(w as never, { location: "eSpaces, Tagamoa", meeting_link: null })).toBe(true);
    expect(readWhere("x".repeat(301), "")).toHaveProperty("error");
  });
  it("only upcoming, live days", () => {
    expect(whereEditable({ status: "confirmed", date: "2026-12-09" }, "2026-12-09")).toBe(true);
    expect(whereEditable({ status: "confirmed", date: "2026-12-08" }, "2026-12-09")).toBe(false);
    expect(whereEditable({ status: "cancelled", date: "2026-12-20" }, "2026-12-09")).toBe(false);
    expect(whereEditable({ status: "confirmed", date: "2026-12-20", finished_at: "x" }, "2026-12-09")).toBe(false);
  });
});

import { B2C_COLUMNS, B2C_LINK_COLUMN, headerProblem, parseB2CCohortSheet, parseB2CRow, readB2CCohort, readB2CSession, B2C_COHORT_COLUMNS } from "@/lib/b2c";

describe("creating a B2C session by hand", () => {
  const base = { program: "AI Copilot Diploma", cohort: "W17", format: "online", day_number: "3", session: "Session 1", date: "2026-12-20", start_time: "19:00", end_time: "21:00" };
  it("an online session keeps its Zoom link and says Online", () => {
    expect(readB2CSession({ ...base, meeting_link: "https://zoom.us/j/1" })).toEqual({
      session: { program: "AI Copilot Diploma", cohort: "W17", format: "online", day_number: 3, session: "Session 1", date: "2026-12-20", start_time: "19:00", end_time: "21:00", location: "Online", meeting_link: "https://zoom.us/j/1" },
    });
  });
  it("an offline session needs its location and drops a link", () => {
    expect(readB2CSession({ ...base, format: "offline" })).toEqual({ error: expect.stringMatching(/location/) });
    expect(readB2CSession({ ...base, format: "offline", location: "Meska office", meeting_link: "https://zoom.us/j/1" })).toMatchObject({ session: { location: "Meska office", meeting_link: null } });
  });
  it("refuses bad times, days and links", () => {
    expect(readB2CSession({ ...base, end_time: "18:00" })).toHaveProperty("error");
    expect(readB2CSession({ ...base, day_number: "0" })).toHaveProperty("error");
    expect(readB2CSession({ ...base, meeting_link: "zoom" })).toHaveProperty("error");
    expect(readB2CSession({ ...base, program: "" })).toEqual({ error: expect.stringMatching(/course name/) });
  });
});

describe("the sheet's optional Zoom link column", () => {
  it("accepts the header with or without it", () => {
    expect(headerProblem([...B2C_COLUMNS])).toBeNull();
    expect(headerProblem([...B2C_COLUMNS, B2C_LINK_COLUMN])).toBeNull();
    expect(headerProblem([...B2C_COLUMNS, "Notes"])).toMatch(/extra column "Notes"/);
  });
  it("reads the link from column N", () => {
    const row = ["P", "C", "Online", 1, "S1", "2026-12-20", "", "19:00", "21:00", "Online", "", "Needs trainer", "No", "https://zoom.us/j/9"];
    expect(parseB2CRow(row, 2)).toMatchObject({ row: { meeting_link: "https://zoom.us/j/9" } });
    expect(parseB2CRow(row.slice(0, 13), 2)).not.toHaveProperty("row.meeting_link");
    expect(parseB2CRow([...row.slice(0, 13), "nope"], 2)).toHaveProperty("error");
  });
});

import { seesTranscripts } from "@/lib/team-access";

describe("who opens the Transcripts page", () => {
  const person = (role: string, permissions: string[], views: string[]) => ({ id: "x", role, real_role: role, permissions, views });
  it("Training Excellence with the dashboard, and Content with View transcripts in any view", () => {
    expect(seesTranscripts(person("approver", ["te.dashboard"], ["approver"]))).toBe(true);
    expect(seesTranscripts(person("growth", ["growth.new_deal", "content.transcripts"], ["growth", "content"]))).toBe(true);
    expect(seesTranscripts(person("growth", ["growth.new_deal", "content.view"], ["growth", "content"]))).toBe(false);
    expect(seesTranscripts(person("approver", ["te.find"], ["approver"]))).toBe(false);
  });
});

describe("readB2CCohort", () => {
  const shared = { program: "AI Copilot Diploma", cohort: "W17", first_day: "1" };
  const row = (date: string, session = "S", start_time = "19:00", end_time = "22:00", trainer = "", format = "online", location = "", meeting_link = "") => ({ session, date, start_time, end_time, trainer, format, location, meeting_link });
  it("never creates a single session", () => {
    expect(readB2CCohort(shared, [row("2026-12-20")])).toEqual({ error: expect.stringMatching(/at least 2/) });
  });
  it("numbers the sessions in date order from the first day", () => {
    const r = readB2CCohort({ ...shared, first_day: "5" }, [row("2026-12-27", "B", "19:00", "22:00", "t1"), row("2026-12-20", "A")]);
    expect(r).toMatchObject({ sessions: [{ session: "A", day_number: 5, trainer: null }, { session: "B", day_number: 6, trainer: "t1" }] });
  });
  it("names the session with a problem and refuses overlaps", () => {
    expect(readB2CCohort(shared, [row("2026-12-20"), row("")])).toEqual({ error: expect.stringMatching(/^Session 2:/) });
    expect(readB2CCohort(shared, [row("2026-12-20"), row("2026-12-20", "S", "21:00", "23:00")])).toEqual({ error: expect.stringMatching(/overlap/) });
    expect(readB2CCohort(shared, [row("2026-12-20", "S", "10:00", "12:00"), row("2026-12-20", "S", "12:00", "14:00")])).toHaveProperty("sessions");
  });
  it("lets one cohort mix online and offline sessions, each with its own place", () => {
    const r = readB2CCohort(shared, [row("2026-12-20", "A", "19:00", "22:00", "", "offline", "Meska office"), row("2026-12-27", "B", "19:00", "22:00", "", "online", "", "https://zoom.us/j/2")]);
    expect(r).toMatchObject({ sessions: [{ format: "offline", location: "Meska office", meeting_link: null }, { format: "online", location: "Online", meeting_link: "https://zoom.us/j/2" }] });
    expect(readB2CCohort(shared, [row("2026-12-20"), row("2026-12-27", "B", "19:00", "22:00", "", "offline")])).toEqual({ error: expect.stringMatching(/^Session 2:.*location/) });
  });
  it("stops past day 100", () => {
    expect(readB2CCohort({ ...shared, first_day: "100" }, [row("2026-12-20"), row("2026-12-27")])).toHaveProperty("error");
  });
});

describe("parseB2CCohortSheet (the cohort template)", () => {
  const head = [...B2C_COHORT_COLUMNS];
  const trainers = [{ id: "t1", full_name: "Hesham Nabil" }];
  const r = (...c: unknown[]) => c;
  it("reads one cohort with mixed formats and matches trainers by name", () => {
    const out = parseB2CCohortSheet(
      [head, r("AI Copilot Diploma", "W17", "Onboarding", "2027-03-01", "19:00", "22:00", "Online", "https://zoom.us/j/1", "", "hesham  nabil"), r("AI Copilot Diploma", "W17", "Session 1", "08/03/2027", 0.4166666, 0.5833333, "Offline", "", "Meska office", ""), r()],
      trainers,
    );
    expect(out).toEqual({
      program: "AI Copilot Diploma",
      cohort: "W17",
      sessions: [
        { session: "Onboarding", date: "2027-03-01", start_time: "19:00", end_time: "22:00", format: "online", meeting_link: "https://zoom.us/j/1", location: "", trainer: "t1" },
        { session: "Session 1", date: "2027-03-08", start_time: "10:00", end_time: "14:00", format: "offline", meeting_link: "", location: "Meska office", trainer: "" },
      ],
    });
  });
  it("refuses another header, two cohorts, unknown trainers and a single session", () => {
    expect(parseB2CCohortSheet([["Program", ...head.slice(1)]], trainers)).toEqual({ errors: [expect.stringMatching(/Column A/)] });
    const two = parseB2CCohortSheet([head, r("A", "W1", "S", "2027-03-01", "10:00", "12:00", "Online"), r("A", "W2", "S", "2027-03-08", "10:00", "12:00", "Online")], trainers);
    expect(two).toEqual({ errors: [expect.stringMatching(/^Row 3: Cohort "W2"/)] });
    const who = parseB2CCohortSheet([head, r("A", "W1", "S", "2027-03-01", "10:00", "12:00", "Online", "", "", "Nobody"), r("A", "W1", "S", "2027-03-08", "10:00", "12:00", "Hybrid")], trainers);
    expect(who).toEqual({ errors: [expect.stringMatching(/^Row 2: Trainer "Nobody"/), expect.stringMatching(/^Row 3: Format/)] });
    expect(parseB2CCohortSheet([head, r("A", "W1", "S", "2027-03-01", "10:00", "12:00", "Online")], trainers)).toEqual({ errors: [expect.stringMatching(/at least 2/)] });
  });
});
