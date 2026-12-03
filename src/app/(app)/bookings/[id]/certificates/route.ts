import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { certificatesPdf, managesCertificates, pdfName, trainingCertificates } from "@/lib/certificates";
import { isUuid } from "@/lib/format";
import { db } from "@/lib/supabase";

// The training's certificates as one PDF, a page per attendee (certificate managers only).
export async function GET(_req: NextRequest, ctx: RouteContext<"/bookings/[id]/certificates">) {
  const u = await getCurrentUser();
  const { id } = await ctx.params;
  if (!(await managesCertificates(u)) || !isUuid(id)) return new NextResponse("Not found", { status: 404 });
  const { data } = await db().from("bookings").select("id, deal_id, batch_id").eq("id", id).maybeSingle();
  const t = data ? await trainingCertificates(data as { id: string; deal_id: string | null; batch_id: string | null }) : null;
  if (!t?.names.length) return new NextResponse("No attendee names yet", { status: 404 });
  const pdf = await certificatesPdf(t);
  return new NextResponse(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${pdfName(t)}"`, "Cache-Control": "no-store" },
  });
}
