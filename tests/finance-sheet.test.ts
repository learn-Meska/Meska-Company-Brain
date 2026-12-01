import { describe, expect, it } from "vitest";
import { financeCategory, financeName, financeRows, type FinanceDay, type FinanceDeal } from "@/lib/finance-sheet";

const deal = (over: Partial<FinanceDeal> = {}): FinanceDeal => ({ id: "d1", company_name: "EBI", segment: "b2b", value_per_day: "80000.00", ...over });
const day = (date: string, over: Partial<FinanceDay> = {}): FinanceDay => ({ deal_id: "d1", program_name: "Treasury Team", date, status: "needs_trainer", industry: "Banking", ...over });

describe("finance sheet rows", () => {
  it("gives a deal one row in its month's tab", () => {
    expect(financeRows([deal()], [day("2026-12-10"), day("2026-12-08"), day("2026-12-09")])).toEqual([
      { key: "d1:2026-12", deal: "d1", tab: "December 2026", month: "December", corporate: "EBI - Treasury Team", rate: 80000, days: 3, category: "Banking", start: "2026-12-08", end: "2026-12-10" },
    ]);
  });
  it("splits a deal over two months, each with its own days and the whole training's dates", () => {
    const rows = financeRows([deal()], [day("2026-12-30"), day("2026-12-31"), day("2027-01-03")]);
    expect(rows.map((r) => [r.tab, r.days, r.start, r.end])).toEqual([
      ["December 2026", 2, "2026-12-30", "2027-01-03"],
      ["January 2027", 1, "2026-12-30", "2027-01-03"],
    ]);
  });
  it("drops cancelled and rejected days, and a deal with none left", () => {
    expect(financeRows([deal()], [day("2026-12-08"), day("2026-12-09", { status: "cancelled" }), day("2026-12-10", { status: "rejected" })])[0]).toMatchObject({ days: 1, end: "2026-12-08" });
    expect(financeRows([deal()], [day("2026-12-08", { status: "cancelled" })])).toEqual([]);
    expect(financeRows([deal()], [])).toEqual([]);
  });
  it("leaves out B2C and test deals", () => {
    expect(financeRows([deal({ segment: "b2c" })], [day("2026-12-08")])).toEqual([]);
    expect(financeRows([deal({ company_name: "QA Company" })], [day("2026-12-08")])).toEqual([]);
    expect(financeRows([deal()], [day("2026-12-08", { program_name: "QA-test" })])).toEqual([]);
    expect(financeRows([deal({ company_name: "Qatar Airways" })], [day("2026-12-08")])).toHaveLength(1);
  });
  it("counts a date once and takes the changed price", () => {
    expect(financeRows([deal({ value_per_day: 82965 })], [day("2026-12-08"), day("2026-12-08")])[0]).toMatchObject({ days: 1, rate: 82965 });
  });
  it("picks the category from the industry", () => {
    for (const i of ["Banking", "Financial Services", "Fintech", "Investment & Asset Management"]) expect(financeCategory(i)).toBe("Banking");
    expect(financeCategory("Pharmaceuticals")).toBe("In Target");
    expect(financeCategory(null)).toBe("");
  });
  it("doesn't repeat the company in the name", () => {
    expect(financeName("Fidia Pharma", "Fidia Pharma - AI for Marketing")).toBe("Fidia Pharma - AI for Marketing");
    expect(financeName(null, "Course")).toBe("Course");
  });
});
