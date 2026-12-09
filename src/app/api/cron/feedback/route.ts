import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { retryFailedEmails } from "@/lib/email";

// Runs hourly (Supabase pg_cron). The trainer's feedback now goes out with the session's feedback report
// (/api/cron/feedback-reports, sendFeedbackReports), so this only re-sends emails Gmail rejected.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const retried = await retryFailedEmails();
  return NextResponse.json({ checked: 0, sent: 0, retried });
}
