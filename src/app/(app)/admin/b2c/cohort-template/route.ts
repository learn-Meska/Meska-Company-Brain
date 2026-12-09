import { can, getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { b2cCohortTemplate } from "@/lib/b2c-xlsx";

// The empty B2C cohort template (the Create a cohort form's columns), for admins only.
export async function GET() {
  const u = await getCurrentUser();
  if (!u || !can(u, "te.b2c")) return new Response("Not found", { status: 404 });
  const { data } = await db().from("trainers").select("full_name").eq("active", true).order("full_name");
  return new Response(await b2cCohortTemplate(((data ?? []) as { full_name: string }[]).map((t) => t.full_name)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="B2C Cohort template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
