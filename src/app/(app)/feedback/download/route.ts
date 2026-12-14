import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { seesFeedbackDashboard } from "@/lib/team-access";
import { applyFilter, readFilter, safeFileName } from "@/lib/feedback-report";
import { loadFeedbackSessions } from "@/lib/feedback-sessions";
import { allWorkbook, XLSX_TYPE } from "@/lib/feedback-xlsx";
import { todayISO } from "@/lib/format";

// Everything the dashboard shows with its current filters, as one Excel file. Admins and Growth.
export async function GET(req: NextRequest) {
  const u = await getCurrentUser();
  if (!u || !seesFeedbackDashboard(u)) return new NextResponse("Not found", { status: 404 });
  const all = await loadFeedbackSessions();
  if (!all) return new NextResponse("The feedback couldn't load. Please try again.", { status: 500 });
  const file = await allWorkbook(applyFilter(all, readFilter(Object.fromEntries(req.nextUrl.searchParams))));
  return new NextResponse(new Uint8Array(file), {
    headers: { "Content-Type": XLSX_TYPE, "Content-Disposition": `attachment; filename="${safeFileName(`Meska feedback - ${todayISO()}`)}.xlsx"`, "Cache-Control": "no-store" },
  });
}
