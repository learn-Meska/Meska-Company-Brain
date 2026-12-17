import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { sendOverlapAlerts } from "@/lib/overlap-alert-job";

// Trainer time clashes (src/lib/overlap-alerts.ts). The 5-minute /api/cron/feedback-reports run sends them; this route
// is for a manual check: ?dry=1 returns the clashes and the email that would go out, without sending or recording it.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await sendOverlapAlerts({ dry: request.nextUrl.searchParams.get("dry") === "1" }));
}
