import { describe, expect, it } from "vitest";
import { amount, collectedPayments, collectionsEmail, dueOn, openPayments, readSheet, readTab, sheetDate, staleSheet, tabMonth } from "@/lib/finance-status";

const NEW = ["Month", "Corporate", "Daily Rate (EGP)", "Number of Days", "Total (EGP)", "Category", "SO Status", "Pending By", "Collected Amount", "Last Update Date", "Training Status", "Comments", "Comments-Finance", "E-Invoice", "Start Date", "End Date"];
const OLD = ["Month", "Corporate", "Daily Rate (EGP)", "Number of Days", "Total (EGP)", "Category", "PO Status", "Collected Amount", "Collected Amount", "Last Update Date", "Comment-Finance", "E-Invoice"];
const nov = readTab("November 2026", [
  ["", ...NEW.slice(1)],
  ["November", "Drive", "75,000", "3", "225,000", "Banking", "Fully Collected", "Finance", "", "", "", "", "", "", "02-Nov-2026", "25-Nov-2026"],
  ["November", "Delta", "70000", "2", "140000", "In Target", "Partially Collected", "", "", "", "", "", "", "", "11-Nov-2026", "10-Dec-2026"],
  ["November", "UAB <b>", "90000", "3", "270000", "Banking", "SO not Created", "Growth Team", "", "", "", "call", "later", "", "15-Nov-2026", "17-Nov-2026"],
  ["November", "Juhayna", "80000", "1", "80000", "In Target", "SO Issued"],
  ["November", "Tams", "100000", "1", "100000"],
  ["November", "Cancelled one", "", "0", "0"],
  [],
  ["", "", "Average Daily", "Total days"],
  ["", "Banking", "81250", "12", "975000"],
]);

describe("reading the finance sheet", () => {
  it("knows the month tabs", () => {
    expect(tabMonth("December 2026")).toBe("2026-12");
    expect(tabMonth("Template 2026")).toBeNull();
    expect(readTab("Clients Payment Status", [["Corporate"]])).toEqual([]);
  });
  it("reads amounts and dates as typed", () => {
    expect(amount("£85,474.09")).toBe(85474.09);
    expect(sheetDate("08-Dec-2026")).toBe("2026-12-08");
    expect(sheetDate("31-Feb-2027")).toBeNull();
    expect(sheetDate("")).toBeNull();
  });
  it("reads each training and stops at the totals", () => {
    expect(nov.map((r) => [r.corporate, r.status])).toEqual([["Drive", "collected"], ["Delta", "partial"], ["UAB <b>", "no_so"], ["Juhayna", "so_issued"], ["Tams", "blank"]]);
    expect(nov[0]).toMatchObject({ month: "2026-11", rate: 75000, days: 3, total: 225000, end: "2026-11-25" });
    expect(nov[2].note).toBe("call · later");
  });
  it("reads the older tabs by their last Collected column", () => {
    const rows = readTab("August 2026", [OLD, ["August", "ABA", "1", "1", "1", "", "S1", "Yes", "Yes"], ["August", "Magrabi", "1", "1", "1", "", "S2", "No", "Yes"], ["August", "Aman", "1", "1", "1", "", "S3", "No", "No"], ["August", "EBI", "1", "1", "1", "", "Not Issued", "No", "No"]]);
    expect(rows.map((r) => r.status)).toEqual(["collected", "collected", "so_issued", "no_so"]);
  });
  it("never takes an empty sheet for no trainings", () => {
    expect(readSheet(null)).toHaveProperty("error");
    expect(readSheet({ tabs: [{ title: "November 2026", values: [NEW] }] })).toHaveProperty("error");
    expect(readSheet({ tabs: [{ title: "November 2026", values: "x" }] })).toHaveProperty("error");
    expect(readSheet({ tabs: [{ title: "June 2026", values: [NEW, ["June", "A", "1", "1", "1"]] }] })).toHaveProperty("rows");
  });
});

describe("what is still to collect", () => {
  it("is due when the training or its month ends, whichever is first", () => {
    expect(dueOn({ month: "2026-11", end: "2026-12-10" })).toBe("2026-11-30");
    expect(dueOn({ month: "2026-11", end: "2026-11-17" })).toBe("2026-11-17");
    expect(dueOn({ month: "2027-02", end: null })).toBe("2027-02-28");
  });
  it("lists finished trainings not fully collected, longest waiting first", () => {
    const open = openPayments(nov, "2026-12-01");
    expect(open.map((r) => [r.corporate, r.late])).toEqual([["UAB <b>", 14], ["Delta", 1], ["Tams", 1], ["Juhayna", 1]]);
    expect(openPayments(nov, "2026-11-17")).toEqual([]);
    expect(openPayments(nov.map((r) => ({ ...r, month: "2026-07" })), "2026-12-01")).toEqual([]);
  });
  it("lists the fully collected ones apart, latest first, even when paid before they end", () => {
    const early = { ...nov[0], corporate: "Paid early", month: "2026-12", end: "2026-12-20" };
    expect(collectedPayments([...nov, early, { ...nov[0], month: "2026-07" }], "2026-12-01").map((r) => [r.corporate, r.late])).toEqual([["Paid early", -19], ["Drive", 6]]);
  });
  it("emails the list with escaped names", () => {
    const e = collectionsEmail(openPayments(nov, "2026-12-01"), { site: "https://x.test", readOn: "2026-12-01", stale: false });
    expect(e.subject).toBe("Collections: 4 finished trainings not fully collected, 3 new this week");
    expect(e.html).toContain("UAB &lt;b&gt;");
    expect(e.html).toContain("EGP 590,000");
    expect(e.html).not.toContain("Drive");
  });
  it("notices that the sheet stopped being read", () => {
    const now = Date.parse("2026-12-10T10:00:00Z");
    expect(staleSheet("2026-12-09T10:00:00Z", now)).toBe(false);
    expect(staleSheet("2026-12-07T10:00:00Z", now)).toBe(true);
  });
});
