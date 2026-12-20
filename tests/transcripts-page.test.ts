// The Transcripts page lists B2B training days and B2C sessions together, each linked to its own ticket and PDF.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { createFakeDb } from "./support/fake-db";

const h = vi.hoisted(() => ({ fake: null as unknown as { client: unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ role: "admin", real_role: "admin" }), can: () => true }));
vi.mock("@/lib/supabase", () => ({ db: () => h.fake.client, fetchAll: async (page: (a: number, b: number) => PromiseLike<unknown>) => page(0, 999) }));

const { default: TranscriptsPage } = await import("@/app/(app)/transcripts/page");
const page = async (q: Record<string, string> = {}) => renderToStaticMarkup(await TranscriptsPage({ params: Promise.resolve({}), searchParams: Promise.resolve({ month: "2026-01", ...q }) }));

beforeEach(() => {
  const fake = createFakeDb();
  const s = { program: "AI Copilot Diploma", cohort: "O13", day_number: 4, date: "2026-01-15", status: "confirmed", trainer_name: "Ahmed" };
  fake.tables.bookings = [{ id: "b1", deal_id: "d1", program_name: "Advanced Tech", day_number: 1, date: "2026-01-10", status: "confirmed" }];
  fake.tables.deals = [{ id: "d1", company_name: "Aman Holding" }];
  fake.tables.b2c_sessions = [
    { ...s, id: "s1", session: "Session 3" },
    { ...s, id: "s2", session: "Session 4", status: "awaiting_trainer" }, // never confirmed, but recorded
    { ...s, id: "s3", session: "Session 5", status: "awaiting_trainer" },
    { ...s, id: "s4", session: "Session 6", status: "cancelled" },
  ];
  fake.tables.b2c_materials = [
    { id: "a1", b2c_session_id: "s1", kind: "audio", file_path: "b2c/s1/audio-1-x.m4a", created_at: "1" },
    { id: "pdf1", b2c_session_id: "s1", kind: "transcript", file_path: "b2c/s1/brief-2-transcript-s1.pdf", created_at: "2" },
    { id: "a2", b2c_session_id: "s2", kind: "audio", file_path: "b2c/s2/audio-1-x.m4a", created_at: "1" },
  ];
  h.fake = fake;
});

it("shows B2C sessions with their cohort, ticket and transcript", async () => {
  const html = await page();
  for (const x of ["Aman Holding", "AI Copilot Diploma O13", 'href="/b2c/s1"', 'href="/transcripts/pdf1"', 'href="/bookings/b1"', "Session 4"]) expect(html).toContain(x);
  expect(html).not.toMatch(/Session [56]/);
});

it("filters by type", async () => {
  expect(await page({ type: "b2b" })).not.toContain("Session 3");
  expect(await page({ type: "b2c" })).not.toContain("Aman Holding");
});
