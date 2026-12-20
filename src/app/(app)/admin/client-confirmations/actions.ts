"use server";

import { revalidatePath } from "next/cache";
import { CLIENT_EMAIL, MAX_BODY, MAX_SUBJECT } from "@/lib/certificate";
import { KIND_LABEL, autoSendOn, daysSignature, isKind } from "@/lib/client-email";
import { approveClientEmail, clientTraining, emailFor, refusal, requireClientEmailManager, sendClientEmail, stageOf, type Training } from "@/lib/client-emails";
import { fmtDate, isUuid, nowTimeCairo, todayISO } from "@/lib/format";
import { audit } from "@/lib/notify";
import { db } from "@/lib/supabase";

const PAGE = "/admin/client-confirmations";

async function find(bookingId: unknown) {
  return typeof bookingId === "string" && isUuid(bookingId) ? clientTraining(bookingId) : null;
}

// The email written again from the training as it is now (after the contact's name changed, or to undo edits).
export async function draftClientEmail(bookingId: string, kind: string, contactName: string) {
  await requireClientEmailManager();
  if (!isKind(kind)) return { error: "Unknown email." };
  const t = await find(bookingId);
  if (!t) return { error: "Training not found." };
  return emailFor({ ...t, contactName: String(contactName ?? "").slice(0, 120), [kind]: t[kind] && { ...t[kind], subject: null } } as Training, kind);
}

// "Confirm" (mode confirm: the system sends it on its day) and "Send now" (mode now), with the text as edited.
// The contact typed here is saved on every day of the training.
export async function submitClientEmail(fd: FormData) {
  const me = await requireClientEmailManager();
  const kind = fd.get("kind");
  if (!isKind(kind)) return { error: "Unknown email." };
  const mode = fd.get("mode");
  if (mode !== "confirm" && mode !== "now") return { error: "Choose Confirm or Send now." };
  const name = String(fd.get("contact_name") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const to = String(fd.get("contact_email") ?? "").trim().toLowerCase();
  const subject = String(fd.get("subject") ?? "").replace(/\s+/g, " ").trim();
  const body = String(fd.get("body") ?? "").trim();
  if (!name) return { error: "Add the point of contact's name." };
  if (!CLIENT_EMAIL.test(to)) return { error: "Add a valid email for the point of contact." };
  if (!subject || subject.length > MAX_SUBJECT) return { error: `Write a subject (up to ${MAX_SUBJECT} characters).` };
  if (!body || body.length > MAX_BODY) return { error: `Write the email (up to ${MAX_BODY} characters).` };
  const t = await find(fd.get("booking_id"));
  if (!t) return { error: "Training not found." };
  // the text on screen was written for other dates
  if (fd.get("signature") !== daysSignature(t.days)) return { error: "The training's dates or location changed while this was open. Close it, reload the page and check the email again." };
  const today = todayISO();
  const no = refusal(t, kind, to, today);
  if (no) return { error: no };

  if (name !== t.contactName || to !== t.contactEmail) {
    const q = db().from("bookings").update({ contact_name: name, contact_email: to });
    const { error } = await (t.dealId ? q.eq("deal_id", t.dealId) : t.batchId ? q.eq("batch_id", t.batchId) : q.eq("id", t.bookingId));
    if (error) return { error: "Couldn't save the contact. Please try again." };
  }

  const inCc = t.growth && t.growth.email.toLowerCase() !== me.email.toLowerCase() ? `you and ${t.growth.name}` : "you";
  const on = mode === "confirm" ? autoSendOn(kind, t.days[0].date, today, nowTimeCairo()) : null;
  if (on) {
    if (!(await approveClientEmail(t, kind, { subject, body, to }, me.id, on))) return { error: "Couldn't save. Please try again." };
    await audit(me.id, "client_email_confirmed", t.bookingId, { kind, to, send_on: on });
    revalidatePath(PAGE);
    return { ok: `Confirmed. It goes to ${to} on ${fmtDate(on, { weekday: "long", day: "numeric", month: "long" })} at about 9 AM, with ${inCc} in CC.` };
  }
  const r = await sendClientEmail(t, kind, { subject, body, to }, me);
  revalidatePath(PAGE);
  if (r === "taken") return { error: "This email was just sent by someone else. Reload the page." };
  if (r === "failed") return { error: "The email couldn't be sent. Please try again." };
  return { ok: `Sent to ${to}, with ${inCc} in CC.` };
}

// Takes back a Confirm before the email goes out. The edited text is kept.
export async function cancelClientEmail(bookingId: string, kind: string) {
  const me = await requireClientEmailManager();
  if (!isKind(kind)) return { error: "Unknown email." };
  const t = await find(bookingId);
  if (!t) return { error: "Training not found." };
  const { data } = await db().from("client_emails").update({ approved_at: null, send_on: null, updated_by: me.id, updated_at: new Date().toISOString() }).eq("training_key", t.key).eq("kind", kind).not("approved_at", "is", null).select("training_key");
  if (!data?.length) return { error: "It's no longer scheduled. Reload the page." };
  await audit(me.id, "client_email_cancelled", t.bookingId, { kind });
  revalidatePath(PAGE);
  return { ok: `${KIND_LABEL[kind]} won't be sent until you confirm it again.` };
}

// The box ticked by hand, when the client was told outside the system. A box ticked by a sent email stays ticked.
export async function tickClientEmail(bookingId: string, kind: string, on: boolean) {
  const me = await requireClientEmailManager();
  if (!isKind(kind)) return { error: "Unknown email." };
  const t = await find(bookingId);
  if (!t) return { error: "Training not found." };
  const saved = t[kind];
  const done = stageOf(t, kind) === "sent";
  if (on === done) return { ok: true };
  if (!on && !saved?.by_hand) return { error: "This email was sent by the system, so the box stays ticked." };
  const now = new Date().toISOString();
  const { error } = await db()
    .from("client_emails")
    .upsert({ training_key: t.key, kind, sent_at: on ? now : null, sent_to: null, by_hand: !!on, days_signature: on ? daysSignature(t.days) : null, approved_at: null, updated_by: me.id, updated_at: now }, { onConflict: "training_key,kind" });
  if (error) return { error: "Couldn't save. Please try again." };
  await audit(me.id, "client_email_ticked", t.bookingId, { kind, on: !!on });
  revalidatePath(PAGE);
  return { ok: true };
}
