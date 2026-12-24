"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ccFor, defaultMessage, FOLLOWUP, followUpEmail, growthPerson, MAX_MESSAGE, rowKey, rowKeys, teamFor, type Person } from "@/lib/collection-followup";
import { seesCollections } from "@/lib/collections-access";
import { sendEmail } from "@/lib/email";
import { openPayments, type Snapshot } from "@/lib/finance-status";
import { todayISO } from "@/lib/format";
import { audit } from "@/lib/notify";
import { getSetting } from "@/lib/scoring";
import { db } from "@/lib/supabase";
import { trainingBatches } from "@/lib/training-batches";

const CHANGED = "This training changed in the finance sheet. Close this and reload the page.";

async function load(key: string, status: string) {
  const me = await requireUser();
  if (!(await seesCollections(me))) redirect("/");
  const [snap, set, batches] = await Promise.all([getSetting<Snapshot | null>("finance_snapshot", null), getSetting("collections_followup", FOLLOWUP), trainingBatches()]);
  const row = openPayments(snap?.rows ?? [], todayISO(), batches).find((r) => rowKey(r) === key);
  if (!row || row.status !== status) return { error: CHANGED };
  const settings = { ...FOLLOWUP, ...set };
  if (teamFor(row.status) === "finance") return { me, row, settings, people: [settings.finance] as Person[], first: settings.finance as Person | null };
  const { data, error } = await db().from("app_users").select("full_name, email, roles").overlaps("roles", ["growth", "admin"]).order("full_name");
  if (error) return { error: "Couldn't load the Growth team. Please try again." };
  const all = (data as { full_name: string; email: string; roles: string[] }[]).map((u) => ({ name: u.full_name, email: u.email, growth: u.roles.includes("growth") }));
  const first = growthPerson(row.growth, all, settings.growth_default);
  return { me, row, settings, people: all.filter((p) => p.growth || p.email === first?.email).map(({ name, email }) => ({ name, email })), first: first && { name: first.name, email: first.email } };
}

// The email as it will be sent. `to` and `message` are null when the window opens: the right person and the standard text.
export async function previewFollowUp(key: string, status: string, to: string | null, message: string | null) {
  const c = await load(String(key), String(status));
  if ("error" in c) return { error: c.error };
  const person = to == null ? c.first : (c.people.find((p) => p.email === to) ?? null);
  const text = message == null ? defaultMessage(c.row) : String(message).slice(0, MAX_MESSAGE);
  const mail = followUpEmail(c.row, { name: person?.name ?? "…", message: text, sender: c.me.full_name });
  return { people: c.people, to: person?.email ?? "", message: text, cc: ccFor(person?.email ?? "", c.row.status, c.me.email, c.settings), ...mail };
}

export async function sendFollowUp(fd: FormData) {
  const key = String(fd.get("key") ?? "");
  const c = await load(key, String(fd.get("status") ?? ""));
  if ("error" in c) return { error: c.error };
  const person = c.people.find((p) => p.email === fd.get("to"));
  if (!person) return { error: "Choose who gets this email." };
  const message = String(fd.get("message") ?? "").trim();
  if (!message || message.length > MAX_MESSAGE) return { error: `Write the message (up to ${MAX_MESSAGE} characters).` };
  // a second click, or a colleague who sent it while this window was open
  const { data: last, error } = await db().from("audit_log").select("created_at").eq("action", "collection_followup_sent").in("details->>key", rowKeys(c.row)).order("created_at", { ascending: false }).limit(1);
  if (error) return { error: "Couldn't check earlier emails. Please try again." };
  if ((last?.[0]?.created_at ?? "") !== String(fd.get("last") ?? "")) return { error: "A follow-up for this training was just sent. Close this and reload the page." };
  const mail = followUpEmail(c.row, { name: person.name, message, sender: c.me.full_name });
  const cc = ccFor(person.email, c.row.status, c.me.email, c.settings);
  if (!(await sendEmail(person.email, mail.subject, mail.html, [], { cc: cc.join(", "), replyTo: c.me.email, noRetry: true }))) return { error: "The email couldn't be sent. Please try again." };
  await audit(c.me.id, "collection_followup_sent", null, { key, training: c.row.corporate, month: c.row.month, status: c.row.status, to: person.email, to_name: person.name });
  revalidatePath("/collections");
  return { ok: `Sent to ${person.name}.` };
}
