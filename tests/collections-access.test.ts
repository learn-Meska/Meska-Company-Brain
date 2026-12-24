import { beforeEach, expect, it, vi } from "vitest";

const setting = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/scoring", () => ({ getSetting: async (_: string, fallback: unknown) => setting.value ?? fallback }));
import { seesCollections } from "@/lib/collections-access";

beforeEach(() => void (setting.value = null));

it("shows Collections to Amr in the Admin view only, not to other admins", async () => {
  expect(await seesCollections({ role: "admin", email: "AmrKhattab@meska.ai" })).toBe(true);
  expect(await seesCollections({ role: "growth", email: "amrkhattab@meska.ai" })).toBe(false);
  expect(await seesCollections({ role: "admin", email: "another@meska.ai" })).toBe(false);
});
it("opens to the logins in the setting, and to nobody when it's unreadable", async () => {
  setting.value = { emails: ["another@meska.ai"] };
  expect(await seesCollections({ role: "admin", email: "another@meska.ai" })).toBe(true);
  setting.value = {};
  expect(await seesCollections({ role: "admin", email: "amrkhattab@meska.ai" })).toBe(false);
});
