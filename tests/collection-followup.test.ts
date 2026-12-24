import { describe, expect, it } from "vitest";
import { ccFor, defaultMessage, FOLLOWUP, followUpEmail, growthPerson, rowKey, teamFor } from "@/lib/collection-followup";
import type { Open } from "@/lib/finance-status";

const row = (o: Partial<Open> = {}): Open => ({ month: "2026-12", corporate: "EG <Bank>", rate: 80000, days: 5, total: 400000, category: "Banking", status: "no_so", pendingBy: "Growth Team", note: "internal note", updated: "", growth: "Ali Salamh", start: "2026-12-10", end: "2026-12-15", due: "2026-12-15", late: 9, ...o });
const people = [{ name: "Aly Salama", email: "aly@x.test" }, { name: "Fatma nasser", email: "fatma@x.test" }, { name: "Youssef Alrefaey", email: FOLLOWUP.growth_default }];

describe("who follows up", () => {
  it("asks Growth for a missing sales order and Finance for the rest", () => {
    expect((["no_so", "blank", "partial", "so_issued"] as const).map(teamFor)).toEqual(["growth", "finance", "finance", "finance"]);
  });
  it("finds the Growth member behind the sheet's spelling", () => {
    const who = (n: string) => growthPerson(n, people, FOLLOWUP.growth_default)?.name ?? null;
    expect(["Ali Salamh", " fatma  Nasser", "Youssef", ""].map(who)).toEqual(["Aly Salama", "Fatma nasser", "Youssef Alrefaey", "Youssef Alrefaey"]);
    expect(who("Someone New")).toBeNull();
  });
  it("copies Finance or management and the sender, once each", () => {
    expect(ccFor("aly@x.test", "no_so", "Me@x.test", FOLLOWUP)).toEqual(["finance@meska.ai", "me@x.test"]);
    expect(ccFor("finance@meska.ai", "partial", "nabilkhalifa@meska.ai", FOLLOWUP)).toEqual(["nabilkhalifa@meska.ai"]);
  });
  it("keeps a training's key when its status changes, not when it's another training", () => {
    expect(rowKey(row())).toBe(rowKey(row({ status: "partial", corporate: "eg  <bank> " })));
    expect(rowKey(row())).not.toBe(rowKey(row({ start: "2026-12-11" })));
  });
});

describe("the email", () => {
  it("says what is needed for each status", () => {
    expect(defaultMessage(row())).toContain("create the sales order");
    expect(defaultMessage(row({ status: "partial" }))).toContain("collect the remaining amount");
    expect(defaultMessage(row({ status: "so_issued" }))).toMatch(/^This training has finished[^]*collect the payment[^]*reply with an update/);
    expect(defaultMessage(row({ status: "blank" }))).toContain("SO Status is empty");
  });
  it("doesn't call a training finished while it goes on next month", () => {
    expect(defaultMessage(row({ status: "partial", end: "2027-01-12", due: "2026-12-31" }))).toMatch(/^The December 2026 days of this training are finished/);
  });
  it("shows the training and escapes what people typed", () => {
    const e = followUpEmail(row(), { name: "Aly Salama", message: "Hi <b>\nthere", sender: "Amr" });
    expect(e.subject).toBe("Action needed: SO not created – EG <Bank> | December 2026");
    for (const x of ["Dear Aly,", "EG &lt;Bank&gt;", "Hi &lt;b&gt;<br>there", "EGP 400,000", "5 × EGP 80,000", "10 Dec 2026 to 15 Dec 2026"]) expect(e.html).toContain(x);
    for (const x of ["Banking", "internal note", "docs.google.com", "<a "]) expect(e.html).not.toContain(x);
  });
});
