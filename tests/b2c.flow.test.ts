// Uploading the B2C template (the Create a cohort columns): check first (nothing saved), then upload (cohorts created).
import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { B2C_COHORT_COLUMNS } from "@/lib/b2c";
import { createFakeDb } from "./support/fake-db";

const h = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import("./support/fake-db").createFakeDb>,
  me: { id: "admin-1", role: "admin" },
  audits: [] as string[],
}));
vi.mock("@/lib/supabase", async () => {
  const real = await vi.importActual<typeof import("@/lib/supabase")>("@/lib/supabase");
  return { db: () => h.fake.client, fetchAll: real.fetchAll, authClient: async () => ({}) };
});
vi.mock("@/lib/auth", async () => {
  const { hasAccess } = await vi.importActual<typeof import("@/lib/team-access")>("@/lib/team-access");
  return {
  requireAccess: async (...keys: string[]) => {
    const u = { team_admin_of: [], permissions: [], real_role: h.me.role, ...h.me };
    if (!keys.some((k) => hasAccess(u, k))) throw new Error("NEXT_REDIRECT /");
    return h.me;
  },
  requireRole: async (...roles: string[]) => {
    if (!roles.includes(h.me.role)) throw new Error("NEXT_REDIRECT /");
    return h.me;
  },
};
});
vi.mock("@/lib/notify", () => ({ audit: async (_a: string, action: string) => void h.audits.push(action) }));
// shooting alerts are sent after the response; nothing to send in these flows
vi.mock("@/lib/shooting-alerts", () => ({ sendShootingAlerts: async () => 0 }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { checkB2CFile, importB2CFile, removeB2CCohort } = await import("../src/app/(app)/admin/b2c/actions");

const TRAINER = "33333333-3333-4333-8333-333333333333";
const time = (hr: number, m = 0) => new Date(Date.UTC(1899, 11, 30, hr, m));
const day = (m: number, d: number) => new Date(Date.UTC(2027, m - 1, d));

// Builds a workbook shaped like the downloadable template (Date and time cells).
async function workbook(rows: unknown[][], header: string[] = [...B2C_COHORT_COLUMNS], name = "B2C template.xlsx") {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("B2C Sessions");
  ws.addRow(header);
  rows.forEach((r) => ws.addRow(r));
  const buf = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const fd = new FormData();
  fd.set("file", new File([buf], name));
  return fd;
}
// two cohorts: W16 offline with a trainer, O12 online without one
const sample = (): unknown[][] => [
  ["AI Copilot Diploma", "W16", "Onboarding", day(3, 6), time(17), time(22), "Offline", "", "Creativa", "omar el monayar"],
  ["AI Copilot Diploma", "W16", "Session 1", day(3, 13), time(17), time(22), "Offline", "", "Creativa", "Omar El Monayar"],
  ["AI Copilot Diploma", "O12", "Onboarding", day(3, 8), time(19), time(20), "Online", "https://zoom.us/j/5", "", ""],
  ["AI Copilot Diploma", "O12", "", day(3, 15), time(19), time(20), "Online", "", "", ""],
];

beforeEach(() => {
  h.fake = createFakeDb({ trainers: [{ id: TRAINER, full_name: "Omar  El Monayar", active: true }] });
  h.me = { id: "admin-1", role: "admin" };
  h.audits = [];
});

describe("B2C upload", () => {
  it("checks the file against the template without saving anything", async () => {
    const r = await checkB2CFile(await workbook(sample()));
    expect(r).toMatchObject({ valid: true, errors: [], total: 4, byStatus: { "Awaiting trainer": 2, "Needs trainer": 2 } });
    expect(r.cohorts).toEqual([
      { program: "AI Copilot Diploma", cohort: "W16", sessions: 2, first: "2027-03-06", last: "2027-03-13", days: "Day 1–2" },
      { program: "AI Copilot Diploma", cohort: "O12", sessions: 2, first: "2027-03-08", last: "2027-03-15", days: "Day 1–2" },
    ]);
    expect(h.fake.writes).toEqual([]);
  });

  it("refuses a file that isn't the template, a non-xlsx file, and a broken workbook", async () => {
    expect((await checkB2CFile(await workbook(sample(), ["Program", "Cohort"]))).errors?.[0]).toMatch(/Row 1 must be the template's header/);
    expect(await checkB2CFile(await workbook(sample(), undefined, "sessions.csv"))).toEqual({ error: "Upload the template as an Excel .xlsx file." });
    const fd = new FormData();
    fd.set("file", new File(["not a workbook"], "x.xlsx"));
    expect((await checkB2CFile(fd)).error).toMatch(/Couldn't open that file/);
    expect((await checkB2CFile(new FormData())).error).toMatch(/Choose the filled B2C template/);
  });

  it("creates every cohort like the form, and never adds the same sessions twice", async () => {
    const r = await importB2CFile(await workbook(sample()));
    expect(r.ok).toBe("Uploaded 4 B2C sessions in 2 cohorts. They're on the calendar now, and their trainers were emailed to confirm.");
    const saved = h.fake.tables.b2c_sessions;
    expect(saved).toHaveLength(4);
    expect(saved[0]).toMatchObject({ program: "AI Copilot Diploma", cohort: "W16", format: "offline", day_number: 1, session: "Onboarding", date: "2027-03-06", start_time: "17:00", end_time: "22:00", location: "Creativa", meeting_link: null, trainer_name: "Omar  El Monayar", trainer_id: TRAINER, status: "awaiting_trainer", delivered: false, imported_by: "admin-1" });
    expect(saved[2]).toMatchObject({ cohort: "O12", format: "online", day_number: 1, location: "Online", meeting_link: "https://zoom.us/j/5", trainer_id: null, status: "needs_trainer" });
    expect(saved[3]).toMatchObject({ cohort: "O12", day_number: 2, session: "Session 2" });
    expect(h.audits).toEqual(["b2c_imported"]);

    // the same file again: every session is already on the calendar
    const again = await checkB2CFile(await workbook(sample()));
    expect(again.valid).toBe(false);
    expect(again.errors).toHaveLength(4);
    expect(again.errors![0]).toMatch(/^Row 2: AI Copilot Diploma W16 already has a session on 2027-03-06 at 17:00/);
    // new sessions of an existing cohort continue its day numbers
    await importB2CFile(await workbook([["AI Copilot Diploma", "w16", "Session 2", day(3, 20), time(17), time(22), "Offline", "", "Creativa", ""], ["AI Copilot Diploma", "W16", "Session 3", day(3, 27), time(17), time(22), "Online", "", "", ""]]));
    expect(h.fake.tables.b2c_sessions.filter((x) => x.cohort === "W16").map((x) => x.day_number)).toEqual([1, 2, 3, 4]);
  });

  it("uploads nothing when any row has a problem", async () => {
    const bad = sample();
    bad[1][6] = "Hybrid";
    bad[2][9] = "Nobody";
    const r = await checkB2CFile(await workbook(bad));
    expect(r.errors).toEqual([expect.stringMatching(/^Row 3: Format/), expect.stringMatching(/^Row 4: Trainer "Nobody"/)]);
    expect(await importB2CFile(await workbook(bad))).toEqual({ error: "The file has 2 problems. Check it again and fix them before uploading." });
    expect(h.fake.tables.b2c_sessions ?? []).toEqual([]);
  });

  it("removes a cohort", async () => {
    await importB2CFile(await workbook(sample()));
    const fd = new FormData();
    fd.set("program", "AI Copilot Diploma");
    fd.set("cohort", "W16");
    expect(await removeB2CCohort(fd)).toEqual({ ok: "Removed AI Copilot Diploma W16 (2 sessions)." });
    expect(h.fake.tables.b2c_sessions.map((s) => s.cohort)).toEqual(["O12", "O12"]);
  });

  it("the downloadable empty template is read back as the template", async () => {
    const { b2cCohortTemplate, readB2CCohortWorkbook } = await import("@/lib/b2c-xlsx");
    const { parseB2CSessionsSheet } = await import("@/lib/b2c");
    const sheet = await readB2CCohortWorkbook(await b2cCohortTemplate(["Omar El Monayar"]));
    expect(parseB2CSessionsSheet(sheet!, [])).toEqual({ errors: ["The sheet has no sessions under the header."] });
  });

  it("is for Add B2C data (company admins and the Operations Coordinator); removing a cohort is for company admins", async () => {
    h.me = { id: "te-1", role: "approver" };
    await expect(checkB2CFile(await workbook(sample()))).rejects.toThrow("NEXT_REDIRECT");
    await expect(importB2CFile(await workbook(sample()))).rejects.toThrow("NEXT_REDIRECT");
    h.me = { id: "ops-1", role: "operations" };
    expect((await checkB2CFile(await workbook(sample()))).valid).toBe(true);
    const fd = new FormData();
    fd.set("program", "AI Copilot Diploma");
    fd.set("cohort", "W16");
    await expect(removeB2CCohort(fd)).rejects.toThrow("NEXT_REDIRECT");
  });
});
