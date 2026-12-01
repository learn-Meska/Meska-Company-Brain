// Pure rules for the Operations finance sheet ("Corporate Trainings Financials- Operations"): which rows each B2B
// deal has there. A deal gets one row per month it trains in, in that month's tab ("December 2026"). The script in
// the sheet (scripts/finance-sheet.gs) reads these rows every 5 minutes and adds or updates its own rows.

export type FinanceDeal = { id: string; company_name: string | null; segment: string; value_per_day: number | string };
export type FinanceDay = { deal_id: string; program_name: string; date: string; status: string; industry: string | null };

export type FinanceRow = {
  key: string; // deal and month: the sheet never holds two rows with the same key
  deal: string;
  tab: string;
  month: string;
  corporate: string;
  rate: number;
  days: number;
  category: "Banking" | "In Target" | "";
  start: string; // first and last day of the whole training, YYYY-MM-DD (the sheet repeats them in every month)
  end: string;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// The finance sheet's two categories: "Banking" is every bank and financial company.
const BANKING = new Set(["banking", "financial services", "fintech", "investment & asset management"]);

export function financeCategory(industry: string | null | undefined): FinanceRow["category"] {
  const name = (industry ?? "").trim().toLowerCase();
  if (!name) return "";
  return BANKING.has(name) ? "Banking" : "In Target";
}

// "EBI" + "Treasury Team" = "EBI - Treasury Team"; a program that already starts with the company stays as it is.
export function financeName(company: string | null, program: string) {
  const c = (company ?? "").trim();
  const p = program.trim();
  if (!c || p.toLowerCase().startsWith(c.toLowerCase())) return p;
  return p ? `${c} - ${p}` : c;
}

// Test trainings (QA...) never reach Finance.
const isTest = (s: string | null) => /^\s*QA([^a-z]|$)/i.test(s ?? "");

const LIVE = (d: FinanceDay) => d.status !== "cancelled" && d.status !== "rejected";

// Every row the sheet should hold. A cancelled deal, or a month with no days left, has no row here: the script keeps
// the row it added, with 0 days and a comment, so Finance's own columns are never lost.
export function financeRows(deals: FinanceDeal[], days: FinanceDay[]): FinanceRow[] {
  const rows: FinanceRow[] = [];
  for (const deal of deals) {
    if (deal.segment !== "b2b" || isTest(deal.company_name)) continue;
    const live = days.filter((d) => d.deal_id === deal.id && LIVE(d)).sort((a, b) => a.date.localeCompare(b.date));
    if (!live.length || isTest(live[0].program_name)) continue;
    const dates = [...new Set(live.map((d) => d.date))];
    const industry = live.find((d) => d.industry)?.industry ?? null;
    for (const ym of [...new Set(dates.map((d) => d.slice(0, 7)))]) {
      const month = MONTHS[Number(ym.slice(5)) - 1];
      rows.push({
        key: `${deal.id}:${ym}`,
        deal: deal.id,
        tab: `${month} ${ym.slice(0, 4)}`,
        month,
        corporate: financeName(deal.company_name, live[0].program_name),
        rate: Number(deal.value_per_day),
        days: dates.filter((d) => d.startsWith(ym)).length,
        category: financeCategory(industry),
        start: dates[0],
        end: dates[dates.length - 1],
      });
    }
  }
  return rows.sort((a, b) => a.start.localeCompare(b.start) || a.key.localeCompare(b.key));
}
