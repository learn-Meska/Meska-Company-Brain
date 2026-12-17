import { describe, expect, it } from "vitest";
import { findClashes, overlapEmail, type OverlapSlot } from "../src/lib/overlap-alerts";

const slot = (o: Partial<OverlapSlot>): OverlapSlot => ({ kind: "b2b", id: "b1", date: "2027-01-12", start: "18:00:00", end: "23:00:00", title: "EG Bank — Day 1", status: "confirmed", person: "t1", personName: "Youssef Al Refaey", role: "trainer", ...o });

describe("trainer time clash alerts", () => {
  it("finds a B2B day and a B2C session of the same trainer whose hours overlap", () => {
    const c = findClashes([slot({}), slot({ kind: "b2c", id: "s1", start: "19:00:00", end: "23:00:00", title: "AI Copilot Diploma O13 — Day 7" })]);
    expect(c).toHaveLength(1);
    expect(c[0].personName).toBe("Youssef Al Refaey");
    expect(c[0].key).toBe("t1|2027-01-12|b2b:b1:18:00-23:00|b2c:s1:19:00-23:00");
  });

  it("finds two B2C sessions and counts co-facilitators and shadowers too", () => {
    const c = findClashes([slot({ kind: "b2c", id: "s1", role: "shadower" }), slot({ kind: "b2c", id: "s2", start: "18:30:00", end: "22:00:00", role: "co-facilitator" })]);
    expect(c).toHaveLength(1);
  });

  it("ignores back-to-back sessions, other days, other people and the same session twice", () => {
    expect(findClashes([slot({}), slot({ id: "b2", start: "09:00:00", end: "18:00:00" })])).toEqual([]);
    expect(findClashes([slot({}), slot({ id: "b2", date: "2027-01-13" })])).toEqual([]);
    expect(findClashes([slot({}), slot({ id: "b2", person: "t2" })])).toEqual([]);
    expect(findClashes([slot({}), slot({ role: "shadower" })])).toEqual([]);
  });

  it("gives a new key when a clashing session's time changes", () => {
    const before = findClashes([slot({}), slot({ kind: "b2c", id: "s1", start: "19:00:00" })])[0].key;
    const after = findClashes([slot({}), slot({ kind: "b2c", id: "s1", start: "20:00:00" })])[0].key;
    expect(after).not.toBe(before);
  });

  it("lists each clash with both sessions, the overlap and links, escaping names", () => {
    const c = findClashes([slot({ personName: "Amr <F>" }), slot({ kind: "b2c", id: "s1", start: "19:00:00", end: "23:30:00", status: "awaiting_trainer" })]);
    const e = overlapEmail(c, "https://site");
    expect(e.subject).toBe("Action needed: Amr <F> is booked on two sessions at the same time (Tue, 12 Jan 2027)");
    expect(e.html).toContain("Amr &lt;F&gt;");
    expect(e.html).toContain("https://site/bookings/b1");
    expect(e.html).toContain("https://site/b2c/s1");
    expect(e.html).toContain("Overlap 7:00 PM – 11:00 PM");
    expect(e.html).toContain("Awaiting confirmation");
    expect(overlapEmail([...c, ...c], "https://site").subject).toBe("Action needed: 2 trainer time clashes found");
  });
});
