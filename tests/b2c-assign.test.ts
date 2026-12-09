// Picking a B2C session's trainer, co-facilitator and shadowers from its ticket.
import { describe, expect, it } from "vitest";
import { b2cSupportChange, b2cTrainerChange, type B2CPeople } from "@/lib/b2c-assign";

const s = (o: Partial<B2CPeople> = {}): B2CPeople => ({ trainer_id: "t1", cofacilitator_id: null, shadower_ids: [], status: "confirmed", date: "2026-12-20", ...o });
const today = "2026-12-09";

describe("b2cTrainerChange", () => {
  it("sends an upcoming session to the new trainer to confirm", () => {
    const r = b2cTrainerChange(s(), "t2", today);
    expect(r).toMatchObject({ past: false, cols: { trainer_id: "t2", status: "awaiting_trainer", trainer_asked_at: null } });
  });
  it("puts a past session on record as confirmed", () => {
    expect(b2cTrainerChange(s({ date: "2026-12-01" }), "t2", today)).toMatchObject({ past: true, cols: { status: "confirmed" } });
  });
  it("removing the trainer makes it need one", () => {
    expect(b2cTrainerChange(s(), null, today)).toMatchObject({ cols: { trainer_id: null, status: "needs_trainer" } });
  });
  it("refuses someone with another role, a cancelled session, and does nothing for the same trainer", () => {
    expect(b2cTrainerChange(s({ shadower_ids: ["t2"] }), "t2", today)).toEqual({ error: expect.stringMatching(/another role/) });
    expect(b2cTrainerChange(s({ status: "cancelled" }), "t2", today)).toEqual({ error: expect.stringMatching(/cancelled/) });
    expect(b2cTrainerChange(s(), "t1", today)).toEqual({ same: true });
  });
});

describe("b2cSupportChange", () => {
  it("adds and removes shadowers one by one", () => {
    expect(b2cSupportChange(s({ shadower_ids: ["a"] }), "shadower", "add", "b")).toMatchObject({ now: ["a", "b"], added: ["b"], removed: [] });
    expect(b2cSupportChange(s({ shadower_ids: ["a", "b"] }), "shadower", "remove", "a")).toMatchObject({ now: ["b"], removed: ["a"] });
  });
  it("sets or clears the one co-facilitator", () => {
    expect(b2cSupportChange(s({ cofacilitator_id: "a" }), "cofacilitator", "set", "b")).toMatchObject({ was: ["a"], now: ["b"] });
    expect(b2cSupportChange(s({ cofacilitator_id: "a" }), "cofacilitator", "set", null)).toMatchObject({ now: [], removed: ["a"] });
    expect(b2cSupportChange(s(), "cofacilitator", "add", "b")).toEqual({ error: expect.any(String) });
  });
  it("one person has one role per session", () => {
    expect(b2cSupportChange(s(), "shadower", "add", "t1")).toEqual({ error: expect.stringMatching(/two roles/) });
    expect(b2cSupportChange(s({ cofacilitator_id: "c" }), "shadower", "add", "c")).toEqual({ error: expect.stringMatching(/two roles/) });
  });
});
