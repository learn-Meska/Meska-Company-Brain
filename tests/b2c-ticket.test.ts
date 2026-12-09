// Who opens a B2C session's ticket from the calendar.
import { describe, expect, it } from "vitest";
import { b2cHref, seesB2CTicket } from "@/lib/b2c-ticket";

const user = (o: Partial<{ role: string; real_role: string; permissions: string[]; trainer_id: string | null }>) => ({
  id: "u1", role: "trainer", real_role: "trainer", permissions: [] as string[], trainer_id: null as string | null, ...o,
});
const s = { id: "s1", trainer_id: "t9" };

describe("B2C ticket", () => {
  it("opens for admins and Training Excellence with the dashboard access", () => {
    expect(b2cHref(user({ role: "admin", real_role: "admin" }), s)).toBe("/b2c/s1");
    expect(b2cHref(user({ role: "approver", real_role: "approver", permissions: ["te.dashboard"] }), s)).toBe("/b2c/s1");
  });
  it("opens for the session's own trainer only", () => {
    expect(b2cHref(user({ trainer_id: "t9" }), s)).toBe("/b2c/s1");
    expect(b2cHref(user({ trainer_id: "t1" }), s)).toBeNull();
    expect(seesB2CTicket(user({ trainer_id: "t1" }), "t9")).toBe(false);
  });
  it("stays a plain card for Growth and Content", () => {
    expect(b2cHref(user({ role: "growth", real_role: "growth", permissions: ["growth.new_deal"] }), s)).toBeNull();
    expect(b2cHref(user({ role: "content", real_role: "content" }), s)).toBeNull();
  });
});
