import { seesTranscripts } from "@/lib/team-access";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { downloadName, isTranscriptPath } from "@/lib/files";
import { isUuid } from "@/lib/format";
import { db } from "@/lib/supabase";

// Download a session transcript PDF through a short-lived signed link (seesTranscripts: the dashboard, or View transcripts).
export async function GET(_req: NextRequest, ctx: RouteContext<"/transcripts/[id]">) {
  const u = await getCurrentUser();
  const { id } = await ctx.params;
  if (!u || !seesTranscripts(u) || !isUuid(id)) return new NextResponse("Not found", { status: 404 });
  const { data: b2b } = await db().from("booking_materials").select("file_path, file_name").eq("id", id).eq("kind", "brief").maybeSingle();
  const { data: b2c } = b2b ? { data: null } : await db().from("b2c_materials").select("file_path, file_name").eq("id", id).eq("kind", "transcript").maybeSingle();
  const f = (b2b ?? b2c) as { file_path: string; file_name: string } | null;
  if (!f || !isTranscriptPath(f.file_path)) return new NextResponse("Not found", { status: 404 });
  const { data: s, error } = await db().storage.from("materials").createSignedUrl(f.file_path, 300, { download: downloadName(f.file_name, f.file_path) });
  if (error || !s) return new NextResponse("Could not open the transcript", { status: 500 });
  return NextResponse.redirect(s.signedUrl);
}
