"use server";

import { revalidatePath } from "next/cache";
import { CLIENT_EMAIL, DEFAULT_CERTIFICATES, lineError, trainingKey } from "@/lib/certificate";
import { certificateSettings, clientRequestFor, requireCertificateManager, trainingCertificates } from "@/lib/certificates";
import { sendEmail } from "@/lib/email";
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

// Emails the client's point of contact asking for the attendee list and/or the logo (white and regular), with the
// sender in CC and as the reply-to address. A name or email typed here is saved on every day of the training.
export async function askClientForCertificates(fd: FormData) {
  const me = await requireCertificateManager();
  const bookingId = String(fd.get("booking_id") ?? "");
  if (!isUuid(bookingId)) return { error: "Training not found." };
  const name = String(fd.get("contact_name") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const email = String(fd.get("contact_email") ?? "").trim().toLowerCase();
  const ask = { names: fd.get("ask_names") === "1", logo: fd.get("ask_logo") === "1" };
  if (!name) return { error: "Add the point of contact's name." };
  if (!CLIENT_EMAIL.test(email)) return { error: "Add a valid email for the point of contact." };
  if (!ask.names && !ask.logo) return { error: "Tick what to ask for: the attendee list, the logo, or both." };
  const { data: day } = await db().from("bookings").select("id, deal_id, batch_id").eq("id", bookingId).maybeSingle();
  const t = day ? await trainingCertificates(day as { id: string; deal_id: string | null; batch_id: string | null }) : null;
  if (!t?.lastDate) return { error: "Training not found." };

  // keep the contact on the training, the same on every day
  const q = db().from("bookings").update({ contact_name: name, contact_email: email });
  await (t.dealId ? q.eq("deal_id", t.dealId) : day!.batch_id ? q.eq("batch_id", day!.batch_id) : q.eq("id", bookingId));

  const { subject, html } = await clientRequestFor(t, name, ask, { name: me.full_name, email: me.email });
  const sent = await sendEmail(email, subject, html, [], { cc: me.email, replyTo: me.email });
  if (!sent) return { error: "The email couldn't be sent. Please try again." };
  await db()
    .from("training_certificates")
    .upsert({ training_key: trainingKey(day!), client_request_sent_at: new Date().toISOString(), client_request_to: email, updated_by: me.id, updated_at: new Date().toISOString() }, { onConflict: "training_key" });
  await audit(me.id, "certificate_client_request", bookingId, { to: email, names: ask.names, logo: ask.logo });
  revalidatePath("/admin/certificates");
  revalidatePath(`/dashboard/${bookingId}`);
  return { ok: `Sent to ${email}, with you in CC. Their reply comes to you.` };
}
