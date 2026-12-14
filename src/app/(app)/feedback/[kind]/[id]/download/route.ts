import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { seesFeedbackDashboard } from "@/lib/team-access";
import { safeFileName, sessionTitle } from "@/lib/feedback-report";
import { loadFeedbackSession } from "@/lib/feedback-sessions";
import { sessionWorkbook, XLSX_TYPE } from "@/lib/feedback-xlsx";
import { isUuid } from "@/lib/format";

// One session's feedback as an Excel file. Admins and Growth.
export async function GET(_req: NextRequest, ctx: RouteContext<"/feedback/[kind]/[id]/download">) {
  const u = await getCurrentUser();
  const { kind, id } = await ctx.params;
  if (!u || !seesFeedbackDashboard(u) || !isUuid(id) || (kind !== "b2b" && kind !== "b2c")) return new NextResponse("Not found", { status: 404 });
  const s = await loadFeedbackSession(kind, id);
  if (!s) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(await sessionWorkbook(s)), {
    headers: { "Content-Type": XLSX_TYPE, "Content-Disposition": `attachment; filename="${safeFileName(`Feedback - ${sessionTitle(s)} - ${s.date}`)}.xlsx"`, "Cache-Control": "no-store" },
  });
}
