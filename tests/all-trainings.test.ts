import { describe, expect, it } from "vitest";
import { b2bWhere, glanceCards, glanceWhere, type GlanceBooking, type GlanceSession } from "@/lib/all-trainings";

const ME = "trainer-me";
const base = { date: "2026-12-23", start_time: "10:00:00", end_time: "15:00:00", location: null, meeting_link: null, trainer_id: "someone", cofacilitator_id: null, shadower_ids: [] };
const day = (o: Partial<GlanceBooking> = {}): GlanceBooking => ({ ...base, id: "b1", program_name: "Oriental Weavers", trainers: { full_name: "Omar El Monayar" }, ...o });
const session = (o: Partial<GlanceSession> = {}): GlanceSession => ({ ...base, id: "s1", program: "Claude Program", cohort: "C6", session: "Session 2", format: "online", trainer_name: "Amr Fahmy", start_time: "19:00:00", end_time: "23:00:00", ...o });

describe("where a card says the training is", () => {
  it("never shows a link", () => {
    expect(glanceWhere({ location: "https://www.google.com/maps?q=30.2,31.7&z=17" })).toBe("Client site");
    expect(glanceWhere({ location: "https://maps.app.goo.gl/abc" })).toBe("Client site");
    expect(glanceWhere({ location: "https://us06web.zoom.us/j/1?pwd=x" })).toBe("Online");
    expect(glanceWhere({ location: "Head Office: https://maps.app.goo.gl/abc" })).toBe("Head Office");
  });
  it("keeps a written place", () => expect(glanceWhere({ location: " eSpaces, Tagamoa " })).toBe("eSpaces, Tagamoa"));
  it("falls back to Online or To be confirmed", () => {
    expect(glanceWhere({ location: null, format: "online" })).toBe("Online");
    expect(glanceWhere({ location: null, meeting_link: "https://zoom.us/j/1" })).toBe("Online");
    expect(glanceWhere({ location: "", format: "offline" })).toBe("To be confirmed");
  });
});

describe("where a B2B card says it is", () => {
  it("never repeats what was written", () => {
    expect(b2bWhere({ location: "Madaar Development Office" })).toBe("Client site");
    expect(b2bWhere({ location: "Online for EBI" })).toBe("Online");
    expect(b2bWhere({ location: "Online via Zoom (6:00 PM KSA time)" })).toBe("Online");
    expect(b2bWhere({ location: "Not Confirmed yet" })).toBe("To be confirmed");
    expect(b2bWhere({ location: null })).toBe("To be confirmed");
  });
});

describe("the cards of All trainings", () => {
  it("never name the client of a B2B training, nor carry a link", () => {
    const cards = glanceCards([day({ location: "Oriental Weavers Office", meeting_link: "https://zoom.us/j/secret" })], [session()], ME);
    for (const c of cards) expect(Object.keys(c).sort()).toEqual(["date", "end_time", "id", "kind", "mine", "start_time", "title", "trainer", "where"]);
    expect(JSON.stringify(cards)).not.toMatch(/zoom|someone|oriental|weavers/i);
    expect(cards.map((c) => [c.kind, c.title, c.trainer, c.where])).toEqual([["B2B", "B2B training", "Omar El Monayar", "Client site"], ["B2C", "Claude Program C6 - Session 2", "Amr Fahmy", "Online"]]);
  });
  it("say when no trainer is set yet, and drop the no-profile note", () => {
    const [b, s] = glanceCards([day({ trainers: null })], [session({ trainer_name: "Sayed (no profile)" })], ME);
    expect([b.trainer, s.trainer]).toEqual(["To be confirmed", "Sayed"]);
  });
  it("mark the trainer's own, co-facilitated and shadowed days", () => {
    const mine = (o: Partial<GlanceBooking>) => glanceCards([day(o)], [], ME)[0].mine;
    expect(mine({ trainer_id: ME })).toBe(true);
    expect(mine({ cofacilitator_id: ME })).toBe(true);
    expect(mine({ shadower_ids: [ME] })).toBe(true);
    expect(mine({})).toBe(false);
    expect(mine({ trainer_id: null })).toBe(false);
  });
  it("are in date and time order, without QA trainings", () => {
    const cards = glanceCards([day({ id: "late", date: "2026-12-24" }), day({ id: "qa", program_name: "QA test" })], [session({ id: "eve" }), session({ id: "am", start_time: "09:00:00" })], ME);
    expect(cards.map((c) => c.id)).toEqual(["am", "eve", "late"]);
  });
});
