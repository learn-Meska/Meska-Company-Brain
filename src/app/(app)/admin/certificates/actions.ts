"use server";

import { revalidatePath } from "next/cache";
import { CLIENT_EMAIL, DEFAULT_CERTIFICATES, MAX_BODY, MAX_SUBJECT, clientEmailHtml, lineError, trainingKey } from "@/lib/certificate";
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

async function trainingOf(bookingId: unknown) {
  if (typeof bookingId !== "string" || !isUuid(bookingId)) return null;
  const { data: day } = await db().from("bookings").select("id, deal_id, batch_id").eq("id", bookingId).maybeSingle();
  const d = day as { id: string; deal_id: string | null; batch_id: string | null } | null;
  const t = d ? await trainingCertificates(d) : null;
  return d && t?.lastDate ? { day: d, t } : null;
}

// The email to the client, written for this training, to read and edit before sending.
export async function draftClientRequest(bookingId: string, contactName: string, ask: { names: boolean; logo: boolean }) {
  await requireCertificateManager();
  const found = await trainingOf(bookingId);
  if (!found) return { error: "Training not found." };
  return clientRequestFor(found.t, String(contactName ?? "").slice(0, 120), { names: !!ask?.names, logo: !!ask?.logo });
}

// Emails the client's point of contact, from the system, with the subject and text as edited, and the person who
// sent it in CC. A name or email typed here is saved on every day of the training.
export async function askClientForCertificates(fd: FormData) {
  const me = await requireCertificateManager();
  const bookingId = String(fd.get("booking_id") ?? "");
  const name = String(fd.get("contact_name") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const email = String(fd.get("contact_email") ?? "").trim().toLowerCase();
  const subject = String(fd.get("subject") ?? "").replace(/\s+/g, " ").trim();
  const body = String(fd.get("body") ?? "").trim();
  const ask = { names: fd.get("ask_names") === "1", logo: fd.get("ask_logo") === "1" };
  if (!name) return { error: "Add the point of contact's name." };
  if (!CLIENT_EMAIL.test(email)) return { error: "Add a valid email for the point of contact." };
  if (!subject || subject.length > MAX_SUBJECT) return { error: `Write a subject (up to ${MAX_SUBJECT} characters).` };
  if (!body || body.length > MAX_BODY) return { error: `Write the email (up to ${MAX_BODY} characters).` };
  const found = await trainingOf(bookingId);
  if (!found) return { error: "Training not found." };
  const { day, t } = found;

  // keep the contact on the training, the same on every day
  const q = db().from("bookings").update({ contact_name: name, contact_email: email });
  await (t.dealId ? q.eq("deal_id", t.dealId) : day.batch_id ? q.eq("batch_id", day.batch_id) : q.eq("id", day.id));

  const sent = await sendEmail(email, subject, clientEmailHtml(body), [], { cc: me.email });
  if (!sent) return { error: "The email couldn't be sent. Please try again." };
  await db()
    .from("training_certificates")
    .upsert({ training_key: trainingKey(day), client_request_sent_at: new Date().toISOString(), client_request_to: email, updated_by: me.id, updated_at: new Date().toISOString() }, { onConflict: "training_key" });
  await audit(me.id, "certificate_client_request", day.id, { to: email, names: ask.names, logo: ask.logo });
  revalidatePath("/admin/certificates");
  revalidatePath(`/dashboard/${day.id}`);
  return { ok: `Sent to ${email}, with you in CC.` };
}

// The two boxes ticked by hand on the dashboard: the certificates are printed, and handed to the trainer.
export async function markCertificates(bookingId: string, field: "printed" | "delivered", on: boolean) {
  const me = await requireCertificateManager();
  if (field !== "printed" && field !== "delivered") return { error: "Unknown box." };
  const found = await trainingOf(bookingId);
  if (!found) return { error: "Training not found." };
  const now = new Date().toISOString();
  const { error } = await db()
    .from("training_certificates")
    .upsert({ training_key: trainingKey(found.day), [`${field}_at`]: on ? now : null, updated_by: me.id, updated_at: now }, { onConflict: "training_key" });
  if (error) return { error: "Couldn't save. Please try again." };
  await audit(me.id, `certificates_${field}`, found.day.id, { on });
  revalidatePath("/admin/certificates");
  return { ok: true, at: on ? now : null };
}
