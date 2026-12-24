import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron";
import { sendEmail, siteUrl } from "@/lib/email";
import { collectionsEmail, openPayments, staleSheet, type Snapshot } from "@/lib/finance-status";
import { nowTimeCairo, todayISO } from "@/lib/format";
import { audit } from "@/lib/notify";
import { getSetting } from "@/lib/scoring";
import { db } from "@/lib/supabase";
import { trainingBatches } from "@/lib/training-batches";

const RECIPIENTS = { to: ["amrkhattab@meska.ai"] };

// Sundays at 10 AM Cairo (pg_cron calls it at 07:00 and 08:00 UTC for summer and winter time): the trainings
// that aren't fully collected, to settings.collections_report. Once a day at most; nothing is sent when the list is empty.
// ?dry=1 returns the email without sending it; ?force=1 sends at another time.
export async function GET(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const dry = request.nextUrl.searchParams.get("dry") === "1";
  const force = request.nextUrl.searchParams.get("force") === "1";
  const today = todayISO();
  const isTime = new Date(`${today}T00:00:00Z`).getUTCDay() === 0 && nowTimeCairo().startsWith("10:");
  if (!dry && !force && !isTime) return NextResponse.json({ skipped: "not Sunday 10 AM in Cairo" });
  if (!dry) {
    const { data: done } = await db().from("audit_log").select("id").eq("action", "collections_report_sent").eq("details->>day", today).limit(1);
    if (done?.length) return NextResponse.json({ skipped: "already sent", day: today });
  }
  const snap = await getSetting<Snapshot | null>("finance_snapshot", null);
  if (!snap) return NextResponse.json({ skipped: "the finance sheet hasn't been read yet" });
  const open = openPayments(snap.rows, today, await trainingBatches());
  const { to } = { ...RECIPIENTS, ...(await getSetting("collections_report", RECIPIENTS)) };
  if (!open.length) return NextResponse.json({ open: 0, to });
  const { subject, html } = collectionsEmail(open, { site: siteUrl(), readOn: snap.synced_at.slice(0, 10), stale: staleSheet(snap.synced_at, Date.now()) });
  if (dry) return NextResponse.json({ open: open.length, to, subject, html });
  await sendEmail(to.join(", "), subject, html);
  await audit(null, "collections_report_sent", null, { day: today, trainings: open.length });
  return NextResponse.json({ open: open.length, to, subject });
}
