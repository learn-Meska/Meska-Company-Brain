// The admins' feedback dashboard, Excel files and emails.
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./support/fake-db";
import { applyFilter, comments, groupBy, readFilter, reportDue, responseTable, scoreCounts, sessionNps, trainerKey, type FeedbackSession, type SessionResponse } from "@/lib/feedback-report";

const h = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import("./support/fake-db").createFakeDb>,
  me: { id: "a1", role: "admin" },
  sent: [] as { link?: string; to: string[]; subject: string; files: { filename: string; content: Buffer }[] }[],
}));
vi.mock("@/lib/supabase", async () => {
  const real = await vi.importActual<typeof import("@/lib/supabase")>("@/lib/supabase");
  return { db: () => h.fake.client, fetchAll: real.fetchAll };
});
vi.mock("@/lib/auth", () => ({
  requireRole: async (role: string) => {
    if (h.me.role !== role) throw new Error("NEXT_REDIRECT /");
    return h.me;
  },
  getCurrentUser: async () => h.me,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/notify", () => ({
  audit: async () => {},
  // TE members need "Get emails", as in the real one
  usersWithRoles: async (role: string) => h.fake.tables.app_users.filter((u) => (u.roles as string[]).includes(role) && (role === "admin" || u.emails)),
  notify: async (to: { email: string }[], n: { link?: string; email: { subject: string; attachments: { filename: string; content: Buffer }[] } }) => void (to.length && h.sent.push({ link: n.link, to: to.map((t) => t.email), subject: n.email.subject, files: n.email.attachments })),
}));

const { sendFeedbackReports } = await import("@/lib/feedback-report-email");
const { setFeedbackEmails } = await import("../src/app/(app)/feedback/actions");
const { sessionWorkbook, allWorkbook } = await import("@/lib/feedback-xlsx");
const perSession = await import("../src/app/(app)/feedback/[kind]/[id]/download/route");
const everything = await import("../src/app/(app)/feedback/download/route");

const B2B = "11111111-1111-4111-8111-111111111111";
const B2C = "22222222-2222-4222-8222-222222222222";
const r = (id: string, recommend: number, created_at: string, text: string | null = null): SessionResponse => ({
  id, recommend, reason: text, created_at,
  answers: [{ id: "recommend", type: "nps", label: "Recommend?", value: recommend }, { id: "reason", type: "text", label: "Why?", value: text }, { id: "ok", type: "yes_no", label: "Practised?", value: recommend > 6 }],
});
const session = (o: Partial<FeedbackSession> = {}): FeedbackSession => ({
  kind: "b2b", id: B2B, client: "Acme", program: "AI Copilot", label: "Day 1", trainerId: "t1", trainerName: "Sara", date: "2026-11-30", start_time: "10:00:00", end_time: "15:00:00", emailedAt: null,
  responses: [r("x1", 10, "2026-11-30T13:00:00+00:00", "Great"), r("x2", 5, "2026-11-30T14:00:00+00:00")],
  ...o,
});

describe("feedback dashboard rules", () => {
  const list = [session(), session({ kind: "b2c", id: B2C, client: null, program: "Diploma O12", trainerId: null, trainerName: "Sayed", date: "2026-12-02", responses: [r("y1", 9, "2026-12-02T20:00:00+00:00", "Nice")] })];
  it("filters by type, trainer, training and dates", () => {
    expect(applyFilter(list, readFilter({ type: "b2c" })).map((s) => s.id)).toEqual([B2C]);
    expect(applyFilter(list, readFilter({ trainer: "name:Sayed" })).map((s) => s.id)).toEqual([B2C]);
    expect(applyFilter(list, readFilter({ program: "Acme · AI Copilot" })).map((s) => s.id)).toEqual([B2B]);
    expect(applyFilter(list, readFilter({ from: "2026-12-01" })).map((s) => s.id)).toEqual([B2C]);
    expect(applyFilter(list, readFilter({ to: "2026-12-01" })).map((s) => s.id)).toEqual([B2B]);
    expect(applyFilter(list, readFilter({ type: "x", from: "soon" }))).toHaveLength(2);
  });
  it("scores and groups", () => {
    expect(sessionNps(list[0])).toBe(0);
    expect(scoreCounts(list)).toEqual([0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1]);
    expect(groupBy(list, trainerKey, (s) => s.trainerName!)).toMatchObject([{ label: "Sara", responses: 2, nps: 0 }, { label: "Sayed", responses: 1, nps: 100 }]);
    expect(comments(list).map((c) => c.text)).toEqual(["Nice", "Great"]);
  });
  it("lays out answers with a column per question, older responses included", () => {
    const t = responseTable([...list[0].responses, { id: "old", recommend: 8, reason: "Fine", created_at: "2026-11-30T12:00:00+00:00", practised: true }]);
    expect(t.rows.map((x) => x.id)).toEqual(["old", "x1", "x2"]);
    expect(t.rows[0].values.slice(0, 2)).toEqual([8, "Fine"]);
    expect(t.rows[2].values[t.columns.indexOf("Practised?")]).toBe("No");
  });
  it("is due 30 minutes after the session ends; later answers wait for the form to close", () => {
    // ends 15:00 Cairo (13:00 UTC), form closes 19:00 UTC
    const w = { ends: new Date("2026-11-30T13:00:00Z"), closes: new Date("2026-11-30T19:00:00Z") };
    const at = (t: string) => Date.parse(t);
    const first = session({ responses: [r("x1", 10, "2026-11-30T12:55:00+00:00")] });
    expect(reportDue(first, w, at("2026-11-30T13:29:00Z"))).toBe(false);
    expect(reportDue(first, w, at("2026-11-30T13:30:00Z"))).toBe(true);
    // the first answer came in later: sent straight away
    expect(reportDue(session({ responses: [r("x1", 10, "2026-11-30T16:00:00+00:00")] }), w, at("2026-11-30T16:05:00Z"))).toBe(true);
    const emailed = session({ emailedAt: "2026-11-30T12:55:00+00:00", responses: [r("x1", 10, "2026-11-30T12:55:00+00:00"), r("x2", 5, "2026-11-30T14:00:00+00:00")] });
    expect(reportDue(emailed, w, at("2026-11-30T15:00:00Z"))).toBe(false);
    expect(reportDue(emailed, w, at("2026-11-30T19:05:00Z"))).toBe(true);
    expect(reportDue({ ...emailed, emailedAt: "2026-11-30T14:00:00+00:00" }, w, at("2026-11-30T19:05:00Z"))).toBe(false);
    // answers after the form would have closed: once they stop for half an hour
    const late = session({ emailedAt: "2026-11-30T14:00:00+00:00", responses: [r("x3", 8, "2026-11-30T21:00:00+00:00")] });
    expect(reportDue(late, w, at("2026-11-30T21:10:00Z"))).toBe(false);
    expect(reportDue(late, w, at("2026-11-30T21:30:00Z"))).toBe(true);
    expect(reportDue(first, w, at("2026-12-15T00:00:00Z"))).toBe(false);
    expect(reportDue(session({ responses: [] }), w, at("2026-11-30T19:05:00Z"))).toBe(false);
  });
});

describe("Excel files", () => {
  const read = async (b: Buffer) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(b as unknown as ArrayBuffer);
    return wb;
  };
  it("has every answer of the session", async () => {
    const wb = await read(await sessionWorkbook(session()));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Summary", "Responses"]);
    expect(wb.getWorksheet("Responses")!.rowCount).toBe(3);
    expect(wb.getWorksheet("Responses")!.getCell("C2").value).toBe(10);
  });
  it("puts all sessions in one file", async () => {
    const wb = await read(await allWorkbook([session(), session({ kind: "b2c", id: B2C, responses: [r("y1", 9, "2026-12-02T20:00:00+00:00")] })]));
    expect(wb.getWorksheet("Sessions")!.rowCount).toBe(3);
    expect(wb.getWorksheet("Responses")!.rowCount).toBe(4);
  });
});

describe("emails and access", () => {
  const now = Date.parse("2026-12-01T06:00:00Z");
  beforeEach(() => {
    h.fake = createFakeDb();
    h.me = { id: "a1", role: "admin" };
    h.sent = [];
    const day = { id: B2B, program_name: "AI Copilot", day_number: 1, date: "2026-11-30", start_time: "10:00:00", end_time: "15:00:00", trainer_id: "t1", feedback_emailed_at: null, trainers: { full_name: "Sara" }, deals: { company_name: "Acme" } };
    const cohort = { id: B2C, program: "Diploma", cohort: "O12", session: "Session 1", date: "2026-11-30", start_time: "19:00:00", end_time: "21:00:00", trainer_id: null, trainer_name: "Sayed", feedback_emailed_at: null };
    h.fake.tables.bookings = [day];
    h.fake.tables.b2c_sessions = [cohort];
    h.fake.tables.feedback_responses = [{ ...r("x1", 10, "2026-11-30T13:00:00+00:00"), booking_id: B2B, bookings: day }];
    h.fake.tables.b2c_feedback_responses = [{ ...r("y1", 9, "2026-11-30T19:00:00+00:00"), b2c_session_id: B2C, b2c_sessions: cohort }];
    h.fake.tables.app_users = [{ id: "a1", email: "a1@test", roles: ["admin"] }, { id: "gone", email: "gone@test", roles: [] }];
    h.fake.tables.settings = [{ id: 1, key: "feedback_report", value: { user_ids: ["a1", "gone"] } }];
  });
  it("sends B2B and B2C sessions once, with the Excel, to current admins only", async () => {
    expect(await sendFeedbackReports(now)).toBe(2);
    expect(h.sent.map((s) => s.to)).toEqual([["a1@test"], ["a1@test"]]);
    expect(h.sent.map((s) => s.subject.slice(0, 12)).sort()).toEqual(["B2B feedback", "B2C feedback"]);
    expect(h.sent.every((s) => s.files[0].filename.endsWith(".xlsx") && s.files[0].content.length > 0)).toBe(true);
    expect(await sendFeedbackReports(now)).toBe(0);
  });
  it("also goes to Training Excellence, who get no dashboard link; an admin in Training Excellence gets one copy", async () => {
    h.fake.tables.app_users.push({ id: "te", email: "te@test", roles: ["approver"], emails: true }, { id: "quiet", email: "quiet@test", roles: ["approver"] }, { id: "both", email: "both@test", roles: ["admin", "approver"], emails: true }, { id: "off", email: "off@test", roles: ["admin"] });
    await sendFeedbackReports(now);
    expect(h.sent.slice(0, 2).map((s) => [s.to, !!s.link])).toEqual([[["a1@test", "both@test"], true], [["te@test"], false]]);
    expect(h.sent.every((s) => s.files.length === 1)).toBe(true);
  });
  it("the session's own trainer gets their copy with the Excel, linked to their session, without the trainer row", async () => {
    h.fake.tables.trainers = [{ id: "t1", user_id: null, email: "sara@test", full_name: "Sara" }, { id: "t2", user_id: "a1", email: "x@test", full_name: "Admin Trainer" }];
    h.fake.tables.b2c_sessions[0].trainer_id = "t2";
    expect(await sendFeedbackReports(now)).toBe(2);
    const mine = h.sent.filter((x) => x.to.includes("sara@test"));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ to: ["sara@test"], link: `/me/bookings/${B2B}` });
    expect(mine[0].subject).toMatch(/^Your participant feedback: /);
    expect(mine[0].files[0].filename).toMatch(/\.xlsx$/);
    // a trainer who is also an admin gets the admins' copy only
    expect(h.sent.filter((x) => x.to.includes("a1@test"))).toHaveLength(2);
    // with nobody on the team list, the trainer still gets it
    h.fake.tables.settings = [];
    h.fake.tables.bookings[0].feedback_emailed_at = null;
    h.sent = [];
    expect(await sendFeedbackReports(now)).toBe(1);
    expect(h.sent.map((x) => x.to)).toEqual([["sara@test"]]);
  });
  it("sends an updated copy when a later answer arrives", async () => {
    await sendFeedbackReports(now);
    h.fake.tables.feedback_responses.push({ ...r("x9", 7, "2026-12-01T05:30:00+00:00"), booking_id: B2B, bookings: h.fake.tables.bookings[0] });
    expect(await sendFeedbackReports(now)).toBe(1);
    expect(h.sent.at(-1)!.subject).toMatch(/^Updated B2B feedback/);
  });
  it("sends and claims nothing while nobody has it on", async () => {
    h.fake.tables.settings = [];
    expect(await sendFeedbackReports(now)).toBe(0);
    expect(h.fake.tables.bookings[0].feedback_emailed_at).toBeNull();
  });
  it("each admin turns on only their own copy; nobody else can", async () => {
    h.fake.tables.settings[0].value = { user_ids: ["other"] };
    h.fake.tables.settings[0].id = undefined;
    await setFeedbackEmails(true);
    expect(h.fake.writes.filter((w) => w.table === "settings").at(-1)!.payload).toEqual({ key: "feedback_report", value: { user_ids: ["other", "a1"] } });
    h.me = { id: "g1", role: "growth" };
    await expect(setFeedbackEmails(true)).rejects.toThrow("NEXT_REDIRECT");
  });
  it("downloads are for admins and Growth only", async () => {
    const ctx = { params: Promise.resolve({ kind: "b2b", id: B2B }) };
    const req = { nextUrl: new URL("http://x/feedback/download") } as never;
    expect((await perSession.GET(req, ctx)).status).toBe(200);
    expect((await everything.GET(req)).status).toBe(200);
    h.me = { id: "g", role: "growth" };
    expect((await perSession.GET(req, ctx)).status).toBe(200);
    expect((await everything.GET(req)).status).toBe(200);
    for (const role of ["approver", "trainer", "content"]) {
      h.me = { id: "u", role };
      expect((await perSession.GET(req, ctx)).status).toBe(404);
      expect((await everything.GET(req)).status).toBe(404);
    }
  });
});
