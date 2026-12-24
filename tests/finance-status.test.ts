import { describe, expect, it } from "vitest";
import { amount, collectedPayments, collectionsEmail, dueOn, monthsText, openPayments, readSheet, readTab, sheetDate, staleSheet, tabMonth } from "@/lib/finance-status";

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
  describe("a training over several months", () => {
    const at = (month: string, start: string | null, end: string | null, days: number, o = {}) => ({ ...nov[3], corporate: "Client", month, start, end, days, total: days * 80000, status: "blank" as const, ...o });
    const list = (rows: ReturnType<typeof at>[], batches = [] as { name: string; dates: string[] }[]) => openPayments(rows, "2027-02-10", batches).map((r) => [monthsText(r), r.days, r.total, r.status, r.due]);
    it("is one row when the sheet gives both months the same dates", () => {
      expect(list([at("2027-01", "2026-12-28", "2027-01-18", 3), at("2026-12", "2026-12-28", "2027-01-18", 1, { status: "collected" })])).toEqual([["December 2026 and January 2027", 4, 320000, "blank", "2027-01-18"]]);
    });
    it("asks the calendar when the dates differ, so two batches stay two", () => {
      const rows = [at("2026-11", "2026-11-18", "2026-11-19", 2), at("2026-12", "2026-12-13", "2026-12-14", 2)];
      const [a, b] = [["2026-11-18", "2026-11-19"], ["2026-12-13", "2026-12-14"]];
      expect(list(rows, [{ name: "Client", dates: a }, { name: "Client", dates: b }])).toHaveLength(2);
      expect(list(rows, [{ name: "Another", dates: [...a, ...b] }])).toHaveLength(2);
      expect(list(rows, [{ name: "Client", dates: [...a, ...b] }])).toEqual([["November and December 2026", 4, 320000, "blank", "2026-12-14"]]);
    });
    it("believes Finance's note in the tabs without dates", () => {
      const rows = [at("2026-09", null, null, 2), at("2026-10", null, null, 1)];
      expect(list(rows)).toHaveLength(2);
      expect(list([rows[0], { ...rows[1], note: "There was 2 days in September" }])).toHaveLength(1);
      expect(list([rows[0], { ...rows[1], note: "There was 3 days in September" }])).toHaveLength(2);
    });
    it("joins the old ones Amr confirmed, in those months only", () => {
      const rows = ["2026-09", "2026-10", "2026-12"].map((m) => at(m, null, null, 1, { corporate: "Infinity Pharma" }));
      expect(list(rows).map((r) => r[0])).toEqual(["September and October 2026", "December 2026"]);
    });
    it("is fully collected only when every month is, and never disappears while it runs", () => {
      const rows = [at("2026-12", "2026-12-28", "2027-01-18", 1, { status: "collected" }), at("2027-01", "2026-12-28", "2027-01-18", 3)];
      expect(collectedPayments(rows, "2027-01-05")).toEqual([]);
      expect(openPayments(rows, "2027-01-05").map((r) => r.late)).toEqual([-13]);
      expect(collectedPayments(rows.map((r) => ({ ...r, status: "collected" as const })), "2027-01-05")).toHaveLength(1);
      expect(collectionsEmail(openPayments(rows, "2027-01-05"), { site: "", readOn: "2027-01-05", stale: false }).html).toContain("Still running, ends 18 Jan 2027");
    });
  });
  it("emails the list with escaped names", () => {
    const e = collectionsEmail(openPayments(nov, "2026-12-01"), { site: "https://x.test", readOn: "2026-12-01", stale: false });
    expect(e.subject).toBe("Collections: 4 trainings not fully collected, 3 new this week");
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
