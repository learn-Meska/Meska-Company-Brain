import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { sendFeedbackReports } from "@/lib/feedback-report-email";

// Runs every 5 minutes (Supabase pg_cron). Emails each session's feedback (B2B and B2C, with an Excel file) to the
// admins who turned it on at /feedback, 30 minutes after the session ends.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ sent: await sendFeedbackReports() });
}
