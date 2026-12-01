// Who a day's trainer list holds: marked-available only, or (Training Excellence) anyone not already booked.
import { describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./support/fake-db";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("./support/fake-db").createFakeDb> }));
vi.mock("@/lib/supabase", () => ({ db: () => h.fake.client }));
const profile = (id: string, total: number, active = true) => ({ id, full_name: id, active, total, skills: [], lookups: [], tier: null });
vi.mock("@/lib/scoring", () => ({
  getTrainerProfiles: async (ids?: string[]) => [profile("marked", 50), profile("unmarked", 90), profile("booked", 80), profile("inactive", 99, false)].filter((t) => !ids || ids.includes(t.id)),
}));
const { searchTrainers } = await import("@/lib/search");
const q = { date: "2099-01-10", start: "10:00", end: "15:00", audienceId: "", functionId: "", industryId: "", skillIds: [] };

describe("searchTrainers", () => {
  h.fake = createFakeDb();
  h.fake.tables.availability = [{ trainer_id: "marked", date: q.date, slot: "morning" }, { trainer_id: "booked", date: q.date, slot: "morning" }];
  h.fake.tables.booking_locks = [{ trainer_id: "booked", date: q.date, slot: "morning", booking_id: "b1" }];
  const ids = async (over = {}) => (await searchTrainers({ ...q, ...over })).matches.map((t) => t.id);
  it("lists only trainers who marked the slot and aren't booked", async () => expect(await ids()).toEqual(["marked"]));
  it("lists anyone active and not booked for Training Excellence, marked first", async () => expect(await ids({ anyAvailability: true })).toEqual(["marked", "unmarked"]));
  it("doesn't count the day's own booking", async () => expect(await ids({ anyAvailability: true, excludeBookingId: "b1" })).toEqual(["booked", "marked", "unmarked"]));
});
