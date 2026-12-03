"use server";

import { revalidatePath } from "next/cache";
import { DEFAULT_CERTIFICATES, lineError } from "@/lib/certificate";
import { certificateSettings, requireCertificateManager } from "@/lib/certificates";
import { isUuid } from "@/lib/format";
import { audit } from "@/lib/notify";
import { db } from "@/lib/supabase";

// The default wording under the name, and who gets the certificate emails.
export async function saveCertificateSettings(fd: FormData) {
  const me = await requireCertificateManager();
  const line1 = String(fd.get("line1") ?? "").replace(/\s+/g, " ").trim() || DEFAULT_CERTIFICATES.line1;
  const line2 = String(fd.get("line2") ?? "").replace(/\s+/g, " ").trim() || DEFAULT_CERTIFICATES.line2;
  const bad = lineError(line1) ?? lineError(line2);
  if (bad) return { error: bad };
  const picked = fd.getAll("recipients").map(String).filter(isUuid);
  if (!picked.length) return { error: "Pick at least one person to get the certificate emails." };
  // only team members who still have a login with staff roles
  const { data } = await db().from("app_users").select("id, roles").in("id", picked);
  const recipients = ((data ?? []) as { id: string; roles: string[] | null }[]).filter((u) => (u.roles ?? []).some((r) => r !== "trainer")).map((u) => u.id);
  if (!recipients.length) return { error: "Pick at least one person to get the certificate emails." };
  const { error } = await db().from("settings").upsert({ key: "certificates", value: { ...(await certificateSettings()), line1, line2, recipients } });
  if (error) return { error: "Couldn't save. Please try again." };
  await audit(me.id, "certificate_settings_saved", null, { line1, line2, recipients: recipients.length });
  revalidatePath("/admin/certificates");
  return { ok: "Saved. Trainings without their own wording use it from now on." };
}
