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

import { B2C_COLUMNS, B2C_LINK_COLUMN, headerProblem, parseB2CRow, readB2CSession } from "@/lib/b2c";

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
