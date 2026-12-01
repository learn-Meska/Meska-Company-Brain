// A tier chosen by hand wins over the score; only people who manage trainers can choose it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./support/fake-db";

const T = "33333333-3333-4333-8333-333333333333";
const ONE = "11111111-1111-4111-8111-111111111111";
const THREE = "11111111-1111-4111-8111-111111111113";
const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("./support/fake-db").createFakeDb>, role: "approver", audits: [] as unknown[] }));
vi.mock("@/lib/supabase", () => ({ db: () => h.fake.client, authClient: async () => ({}), fetchAll: async () => ({ data: [], error: null }) }));
vi.mock("@/lib/auth", () => {
  const manager = async () => {
    if (!["admin", "approver"].includes(h.role)) throw new Error("NEXT_REDIRECT /");
    return { id: "me", role: h.role };
  };
  return { requireTrainerManager: manager, requireSettingsEditor: manager, requireRole: manager, requireUser: manager, requireAccess: manager, can: () => true };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/notify", async (o) => ({ ...(await o<typeof import("@/lib/notify")>()), audit: async (...a: unknown[]) => void h.audits.push(a) }));

const { trainerTier } = await import("@/lib/scoring");
const { setTrainerPhase, setTrainerTier } = await import("@/app/(app)/admin/actions");
const tiers = [{ id: ONE, name: "Tier 1", min_score: 85, color: "#000000", audience_ids: [] }, { id: THREE, name: "Tier 3", min_score: 0, color: "#000000", audience_ids: [] }];
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe("trainerTier", () => {
  it("follows the score until a tier is chosen", () => {
    expect(trainerTier(90, null, tiers)).toMatchObject({ tier: tiers[0], tier_override: null });
    expect(trainerTier(40, ONE, tiers)).toMatchObject({ tier: tiers[0], calculated_tier: tiers[1], tier_override: ONE });
  });
  it("ignores a tier that was deleted", () => expect(trainerTier(40, "gone", tiers)).toMatchObject({ tier: tiers[1], tier_override: null }));
});

describe("setTrainerPhase", () => {
  const t = () => h.fake.tables.trainers[0];
  const move = (o: Record<string, string>) => setTrainerPhase(form({ id: T, from: "contracting", ...o }));
  beforeEach(() => {
    h.fake = createFakeDb({ trainers: [{ id: T, full_name: "Trainer One", phase: "contracting", also_shadowing: true }] });
    h.role = "approver";
    h.audits = [];
  });
  it.each(["admin", "approver"])("%s moves a trainer on, and Shadowing clears the alongside mark", async (role) => {
    h.role = role;
    expect(await move({ phase: "upskilling" })).toEqual({ ok: expect.stringMatching(/moved to Upskilling/) });
    expect(await move({ from: "upskilling", phase: "shadowing" })).toEqual({ ok: expect.stringMatching(/moved to Shadowing/) });
    expect(t()).toMatchObject({ phase: "shadowing", also_shadowing: false });
    expect(h.audits).toHaveLength(2);
  });
  it("marks shadowing alongside without moving", async () => {
    expect(await move({ phase: "contracting", also_shadowing: "off" })).toEqual({ ok: expect.stringMatching(/no longer shadows/) });
    expect(t()).toMatchObject({ phase: "contracting", also_shadowing: false });
  });
  it("refuses unknown phases and a stale page", async () => {
    expect(await move({ phase: "applied" })).toEqual({ error: expect.any(String) });
    expect(await move({ from: "shadowing", phase: "active" })).toEqual({ error: expect.stringMatching(/in the meantime/) });
    expect(t()).toMatchObject({ phase: "contracting" });
  });
  it.each(["growth", "trainer", "content"])("%s can't", async (role) => {
    h.role = role;
    await expect(move({ phase: "active" })).rejects.toThrow(/REDIRECT/);
  });
});

describe("setTrainerTier", () => {
  const tierOf = () => h.fake.tables.trainers[0].tier_override;
  beforeEach(() => {
    h.fake = createFakeDb({ trainers: [{ id: T, full_name: "Trainer One", tier_override: null }] });
    h.fake.tables.tiers = [{ id: ONE, name: "Tier 1" }];
    h.role = "approver";
    h.audits = [];
  });
  it.each(["admin", "approver"])("%s sets a tier and goes back to the score", async (role) => {
    h.role = role;
    expect(await setTrainerTier(form({ id: T, tier: ONE }))).toEqual({ ok: "Trainer One is now Tier 1." });
    expect(tierOf()).toBe(ONE);
    expect(await setTrainerTier(form({ id: T, tier: "" }))).toEqual({ ok: expect.stringMatching(/follows the score/) });
    expect(tierOf()).toBe(null);
    expect(h.audits).toHaveLength(2);
  });
  it("refuses an unknown tier or trainer", async () => {
    expect(await setTrainerTier(form({ id: T, tier: THREE }))).toEqual({ error: expect.stringMatching(/no longer exists/) });
    expect(await setTrainerTier(form({ id: ONE, tier: ONE }))).toEqual({ error: "Trainer not found." });
    expect(tierOf()).toBe(null);
  });
  it.each(["growth", "trainer", "content"])("%s can't", async (role) => {
    h.role = role;
    await expect(setTrainerTier(form({ id: T, tier: ONE }))).rejects.toThrow(/REDIRECT/);
    expect(tierOf()).toBe(null);
  });
});
