"use server";

import { revalidatePath } from "next/cache";
import { cleanNames, lineError, namesError, trainingKey } from "@/lib/certificate";
import { BUCKET, requireCertificateManager, sendIfReady, trainingCertificates } from "@/lib/certificates";
import { isUuid } from "@/lib/format";
import { audit } from "@/lib/notify";
import { db } from "@/lib/supabase";

// Certificates: the client's logo, the attendee names (trainings without a deal) and this training's wording.
// Only the certificate managers (settings.certificates.managers). Every change that completes the certificates emails them right away
// when the last day is near (sendIfReady); otherwise the daily check does it.

type Day = { id: string; deal_id: string | null; batch_id: string | null };

async function dayOf(bookingId: unknown) {
  if (typeof bookingId !== "string" || !isUuid(bookingId)) return null;
  const { data } = await db().from("bookings").select("id, deal_id, batch_id").eq("id", bookingId).maybeSingle();
  return data as Day | null;
}

const safeKey = (key: string) => key.replace(/[^\w-]/g, "");

async function save(d: Day, actor: string, fields: Record<string, unknown>) {
  const { error } = await db()
    .from("training_certificates")
    .upsert({ training_key: trainingKey(d), ...fields, updated_by: actor, updated_at: new Date().toISOString() }, { onConflict: "training_key" });
  if (error) {
    console.error("[certificates]", error.message);
    return false;
  }
  return true;
}

async function after(d: Day) {
  const t = await trainingCertificates(d);
  const sent = t ? await sendIfReady(t).catch((e) => (console.error("[certificates] send", e), false)) : false;
  revalidatePath(`/dashboard/${d.id}`);
  revalidatePath(`/bookings/${d.id}`);
  return sent;
}

const sentNote = (sent: boolean) => (sent ? " The certificates were emailed." : "");

// Files go straight from the browser to storage with a one-time signed URL.
export async function createLogoUpload(bookingId: string, fileName: string) {
  await requireCertificateManager();
  const d = await dayOf(bookingId);
  if (!d) return { error: "Training not found." };
  const ext = /\.png$/i.test(String(fileName)) ? "png" : "jpg";
  const path = `${safeKey(trainingKey(d))}/logo-${Date.now()}.${ext}`;
  const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) return { error: "Couldn't start the upload. Please try again." };
  return { path, token: data.token };
}

export async function saveLogo(bookingId: string, path: string, fileName: string) {
  const me = await requireCertificateManager();
  const d = await dayOf(bookingId);
  if (!d) return { error: "Training not found." };
  if (typeof path !== "string" || !new RegExp(`^${safeKey(trainingKey(d))}/logo-\\d+\\.(png|jpg)$`).test(path)) return { error: "Invalid upload." };
  const { data: old } = await db().from("training_certificates").select("logo_path").eq("training_key", trainingKey(d)).maybeSingle();
  if (!(await save(d, me.id, { logo_path: path, logo_name: String(fileName).slice(0, 200) }))) return { error: "Couldn't save. Please try again." };
  const prev = (old as { logo_path: string | null } | null)?.logo_path;
  if (prev && prev !== path) await db().storage.from(BUCKET).remove([prev]);
  await audit(me.id, "certificate_logo_uploaded", d.id, { file: fileName });
  return { ok: `Logo saved.${sentNote(await after(d))}` };
}

export async function removeLogo(bookingId: string) {
  const me = await requireCertificateManager();
  const d = await dayOf(bookingId);
  if (!d) return { error: "Training not found." };
  const { data: old } = await db().from("training_certificates").select("logo_path").eq("training_key", trainingKey(d)).maybeSingle();
  const prev = (old as { logo_path: string | null } | null)?.logo_path;
  if (!prev) return { ok: "Removed." };
  if (!(await save(d, me.id, { logo_path: null, logo_name: null }))) return { error: "Couldn't save. Please try again." };
  await db().storage.from(BUCKET).remove([prev]);
  await after(d);
  return { ok: "Logo removed." };
}

// The attendee names, pasted or from a CSV. For a deal they replace its participant list on the certificates
// only (the deal keeps its list); an empty list goes back to the participant list.
export async function saveCertificateNames(bookingId: string, names: string[]) {
  const me = await requireCertificateManager();
  const d = await dayOf(bookingId);
  if (!d) return { error: "Training not found." };
  if (!Array.isArray(names) || names.some((n) => typeof n !== "string")) return { error: "The list couldn't be read." };
  if (d.deal_id && !cleanNames(names).length) {
    if (!(await save(d, me.id, { names: null }))) return { error: "Couldn't save. Please try again." };
    return { ok: `Back to the deal's participant list.${sentNote(await after(d))}` };
  }
  const list = cleanNames(names);
  const bad = namesError(list);
  if (bad) return { error: bad };
  if (!(await save(d, me.id, { names: list }))) return { error: "Couldn't save. Please try again." };
  await audit(me.id, "certificate_names_uploaded", d.id, { count: list.length });
  return { ok: `${list.length} name${list.length === 1 ? "" : "s"} saved.${sentNote(await after(d))}` };
}

// This training's wording; an empty line uses the default.
export async function saveCertificateWording(bookingId: string, fd: FormData) {
  const me = await requireCertificateManager();
  const d = await dayOf(bookingId);
  if (!d) return { error: "Training not found." };
  const reset = fd.get("reset") === "1";
  const line1 = reset ? "" : String(fd.get("line1") ?? "").replace(/\s+/g, " ").trim();
  const line2 = reset ? "" : String(fd.get("line2") ?? "").replace(/\s+/g, " ").trim();
  const bad = lineError(line1) ?? lineError(line2);
  if (bad) return { error: bad };
  if (!(await save(d, me.id, { line1: line1 || null, line2: line2 || null }))) return { error: "Couldn't save. Please try again." };
  return { ok: `${reset ? "Back to the default wording." : "Wording saved."}${sentNote(await after(d))}` };
}
