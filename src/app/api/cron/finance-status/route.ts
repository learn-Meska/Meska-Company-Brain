import { NextResponse, type NextRequest } from "next/server";
import { readSheet } from "@/lib/finance-status";
import { sheetKeyOk } from "@/lib/sheet-key";
import { db } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// Called every hour by scripts/finance-status.gs in the finance sheet, with every month tab's cells:
// {"tabs": [{"title": "December 2026", "values": [[...]]}]}. Replaces the copy the Collections and Management pages read.
// Its key (settings.finance_status) can only replace this copy; it reads nothing.
export async function POST(request: NextRequest) {
  if (!(await sheetKeyOk(request, "finance_status"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const read = readSheet(await request.json().catch(() => null));
  if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });
  const { error } = await db().from("settings").upsert({ key: "finance_snapshot", value: { synced_at: new Date().toISOString(), rows: read.rows } });
  if (error) return NextResponse.json({ error: "database" }, { status: 500 });
  return NextResponse.json({ ok: true, rows: read.rows.length });
}
