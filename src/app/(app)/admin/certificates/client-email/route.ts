import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { clientRequestFor, managesCertificates, trainingCertificates } from "@/lib/certificates";
import { isUuid } from "@/lib/format";
import { db } from "@/lib/supabase";

// A preview of the email to the client (certificate managers only): ?booking=<id>&names=1&logo=1&name=<contact>
export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  const p = req.nextUrl.searchParams;
  const id = p.get("booking") ?? "";
  if (!me || !(await managesCertificates(me)) || !isUuid(id)) return new NextResponse("Not found", { status: 404 });
  const { data } = await db().from("bookings").select("id, deal_id, batch_id, contact_name").eq("id", id).maybeSingle();
  const t = data ? await trainingCertificates(data as { id: string; deal_id: string | null; batch_id: string | null }) : null;
  if (!t?.lastDate) return new NextResponse("Not found", { status: 404 });
  const name = p.get("name") || (data as { contact_name: string | null }).contact_name || "";
  const { subject, html } = await clientRequestFor(t, name, { names: p.get("names") === "1", logo: p.get("logo") === "1" }, { name: me.full_name, email: me.email });
  // the Meska logo is attached to the real email; here it's served from the site
  const page = html
    .replace("cid:meska-logo", "/brand/logo-horizontal-white-text.png")
    .replace("<table", `<div style="max-width:600px;margin:16px auto 0;font:13px Arial;color:#5E6B82">Subject: <b>${subject.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</b></div><table`);
  return new NextResponse(page, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
