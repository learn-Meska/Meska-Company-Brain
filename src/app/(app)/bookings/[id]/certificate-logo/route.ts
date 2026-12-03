import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { trainingKey } from "@/lib/certificate";
import { logoImage, managesCertificates } from "@/lib/certificates";
import { isUuid } from "@/lib/format";
import { db } from "@/lib/supabase";

// The client's logo as it appears on the certificates (white when the original wouldn't show on the navy).
export async function GET(_req: NextRequest, ctx: RouteContext<"/bookings/[id]/certificate-logo">) {
  const u = await getCurrentUser();
  const { id } = await ctx.params;
  if (!(await managesCertificates(u)) || !isUuid(id)) return new NextResponse("Not found", { status: 404 });
  const { data: b } = await db().from("bookings").select("id, deal_id, batch_id").eq("id", id).maybeSingle();
  if (!b) return new NextResponse("Not found", { status: 404 });
  const { data: row } = await db().from("training_certificates").select("logo_path").eq("training_key", trainingKey(b as { id: string; deal_id: string | null; batch_id: string | null })).maybeSingle();
  const path = (row as { logo_path: string | null } | null)?.logo_path;
  const logo = path ? await logoImage(path) : null;
  if (!logo) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(logo.data), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" } });
}
