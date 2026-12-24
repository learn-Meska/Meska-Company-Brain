import { NextResponse, type NextRequest } from "next/server";
import { financeRows, type FinanceDay, type FinanceDeal } from "@/lib/finance-sheet";
import { sheetKeyOk } from "@/lib/sheet-key";
import { db, fetchAll } from "@/lib/supabase";

export const dynamic = "force-dynamic";

type DayRow = Omit<FinanceDay, "industry"> & { industry: { name: string } | null };

// Read every 5 minutes by the script in the Operations finance sheet (scripts/finance-sheet.gs): the rows every
// B2B deal has there. Read-only. Any database error is a 500, so the script never mistakes it for "no deals".
export async function GET(request: NextRequest) {
  if (!(await sheetKeyOk(request, "finance_sheet"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const [deals, days] = await Promise.all([
    fetchAll<FinanceDeal>((from, to) => db().from("deals").select("id, company_name, segment, value_per_day").order("id").range(from, to)),
    fetchAll<DayRow>((from, to) =>
      db().from("bookings").select("deal_id, program_name, date, status, industry:lookups!bookings_industry_id_fkey(name)").not("deal_id", "is", null).order("id").range(from, to),
    ),
  ]);
  if (deals.error || days.error) {
    console.error("[finance-sheet]", deals.error ?? days.error);
    return NextResponse.json({ error: "database" }, { status: 500 });
  }
  const rows = financeRows(deals.data, days.data.map((d) => ({ ...d, industry: d.industry?.name ?? null })));
  return NextResponse.json({ ok: true, rows }, { headers: { "Cache-Control": "no-store" } });
}
