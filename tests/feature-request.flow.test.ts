// A request from sending to its answer: who sees it, who is told, and what the history keeps.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./support/fake-db";

const h = vi.hoisted(() => ({ fake: null as unknown as { client: unknown }, me: {} as Record<string, unknown>, told: [] as { to: string[]; title: string; email: boolean; body?: string }[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("404"); } }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => h.me, ROLE_LABEL: { admin: "Admin", growth: "Growth", trainer: "Trainer" } }));
vi.mock("@/lib/client-emails", () => ({ clientEmailManagers: async () => ["amr"] }));
vi.mock("@/lib/scoring", () => ({ getSetting: async (_: string, d: unknown) => d }));
vi.mock("@/lib/supabase", () => ({ db: () => h.fake.client, fetchAll: async (page: (a: number, b: number) => PromiseLike<unknown>) => page(0, 999) }));
vi.mock("@/lib/notify", async (orig) => ({
  ...(await orig<object>()),
  audit: async () => {},
  notify: async (to: ({ email: string } | null)[], n: { title: string; body?: string; email?: unknown }) => {
    if (to.some(Boolean)) h.told.push({ to: to.flatMap((t) => (t ? [t.email] : [])), title: n.title, email: !!n.email, body: n.body });
  },
}));

const { sendFeatureRequest, answerFeatureRequest, mergeFeatureRequest, replyToFeatureRequest } = await import("@/app/(app)/feature-requests/actions");
const { myFeatureRequests } = await import("@/lib/feature-requests");

const AMR = { id: "amr", full_name: "Amr K", email: "amr@meska.test", role: "admin", real_role: "admin", roles: ["admin"] };
const FATMA = { id: "fatma", full_name: "Fatma N", email: "fatma@meska.test", role: "growth", real_role: "growth", roles: ["growth"] };
const SARA = { id: "sara", full_name: "Sara A", email: "sara@meska.test", role: "trainer", real_role: "trainer", roles: [] };
let fake: ReturnType<typeof createFakeDb>;
const form = (x: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(x)) fd.set(k, v);
  return fd;
};
const requests = () => fake.tables.feature_requests;
async function send(who: object, x: Record<string, string> = {}) {
  h.me = who as Record<string, unknown>;
  expect(await sendFeatureRequest(form({ kind: "idea", area: "growth", title: "Dark mode", description: "A dark theme, please.", ...x }))).toEqual({ ok: expect.any(String) });
  // the database fills these in
  const r = requests().at(-1)!;
  for (const [k, v] of Object.entries({ status: "new", expected_on: null, merged_into: null, created_at: `2026-12-2${requests().length}` })) r[k] ??= v;
  return String(r.id);
}
const answer = (id: string, x: Record<string, string>) => {
  h.me = AMR;
  return answerFeatureRequest(form({ id, was: String(requests().find((r) => r.id === id)!.status), expected_on: "", message: "", ...x }));
};

beforeEach(() => {
  fake = createFakeDb({ trainers: [{ id: "t1", user_id: "sara", full_name: "Sara A" }] });
  fake.tables.app_users = [AMR, FATMA, SARA];
  Object.assign(h, { fake, told: [] });
});

describe("feature requests", () => {
  it("keeps who asked and their role; an idea rings the bell, a problem is emailed too", async () => {
    await send(FATMA);
    await send(SARA, { kind: "problem", title: "Page is blank" });
    expect(requests()[0]).toMatchObject({ created_by: "fatma", created_by_name: "Fatma N", created_by_role: "growth" });
    expect(h.told).toMatchObject([
      { to: [AMR.email], title: "Feature requested: Dark mode", email: false },
      { to: [AMR.email], title: "Problem reported: Page is blank", email: true },
    ]);
  });

  it("an answer reaches the sender, a trainer included, and stays in the history", async () => {
    const id = await send(SARA);
    h.told = [];
    expect(await answer(id, { status: "planned", expected_on: "2099-01-10", message: "Good idea" })).toEqual({ ok: expect.any(String) });
    expect(requests()[0]).toMatchObject({ status: "planned", expected_on: "2099-01-10" });
    expect(fake.tables.feature_request_updates).toMatchObject([{ author_name: "Amr K", by_manager: true, message: "Good idea", status_from: "new", status_to: "planned", expected_from: null, expected_to: "2099-01-10" }]);
    expect(h.told).toMatchObject([{ to: [SARA.email], title: "Your request is planned: Dark mode", email: true }]);
  });

  it("only a manager answers or merges, and only the sender replies", async () => {
    const id = await send(FATMA);
    h.me = SARA;
    await expect(answerFeatureRequest(form({ id, was: "new", status: "done" }))).rejects.toThrow("404");
    await expect(mergeFeatureRequest(form({ id, into: id }))).rejects.toThrow("404");
    expect(await replyToFeatureRequest(form({ id, message: "hello" }))).toEqual({ error: "Request not found." });
    h.me = FATMA;
    h.told = [];
    expect(await replyToFeatureRequest(form({ id, message: "One more detail" }))).toEqual({ ok: "Reply sent." });
    expect(h.told).toMatchObject([{ to: [AMR.email], title: "Reply on a request: Dark mode" }]);
    expect((await myFeatureRequests("sara")).length).toBe(0);
  });

  it("doesn't save over a change made meanwhile", async () => {
    const id = await send(FATMA);
    await answer(id, { status: "planned" });
    expect(await answerFeatureRequest(form({ id, was: "new", status: "done", expected_on: "", message: "" }))).toEqual({ error: expect.stringMatching(/changed in the meantime/) });
    expect(requests()[0].status).toBe("planned");
  });

  it("a merged request follows the other one, without its replies, and can be brought back", async () => {
    const main = await send(FATMA);
    const copy = await send(SARA, { title: "Night theme" });
    h.me = AMR;
    expect(await mergeFeatureRequest(form({ id: copy, into: copy }))).toEqual({ error: expect.any(String) });
    expect(await mergeFeatureRequest(form({ id: copy, into: main }))).toEqual({ ok: expect.any(String) });
    h.told = [];
    await answer(main, { status: "done", message: "Only for Fatma" });
    expect(h.told.map((t) => [t.to[0], t.title])).toEqual([
      [FATMA.email, "Your request is done: Dark mode"],
      [SARA.email, "Your request is done: Night theme"],
    ]);
    expect(h.told[1].body ?? "").not.toMatch(/Fatma/);
    expect((await myFeatureRequests("sara"))[0]).toMatchObject({ title: "Night theme", status: "done" });
    await answer(copy, { status: "new" });
    expect(requests()[1]).toMatchObject({ status: "new", merged_into: null });
  });
});
