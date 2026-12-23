import "server-only";
import { notFound } from "next/navigation";
import { getCurrentUser } from "./auth";
import { clientEmailBlocks, clientEmailHtml, daysUntil, trainingKey } from "./certificate";
import { certificateSettings } from "./certificates";
import {
  KIND_LABEL,
  autoSendOn,
  blockers,
  confirmationDraft,
  confirmationStage,
  daysSignature,
  headingOf,
  needsNudge,
  reminderDraft,
  reminderStage,
  sendBy,
  unanswered,
  withoutTrainer,
  type ClientDay,
  type ClientEmailKind,
  type Stage,
} from "./client-email";
import { esc, sendEmail } from "./email";
import { fmtDate, nowTimeCairo, todayISO } from "./format";
import { audit, notify, staffById } from "./notify";
import { getSetting } from "./scoring";
import { db, fetchAll } from "./supabase";

const DEAD = ["cancelled", "rejected"];
const PAGE = "/admin/client-confirmations";
export const clientEmailPath = (bookingId: string, kind: ClientEmailKind) => `${PAGE}?open=${bookingId}&kind=${kind}`;

// ---------- Who manages them ----------

// The logins that approve and send the client emails, and get the alerts (settings.client_emails.managers;
// until that is set, the certificate managers).
export async function clientEmailManagers(): Promise<string[]> {
  const own = await getSetting<{ managers?: string[] }>("client_emails", {});
  return own.managers?.length ? own.managers : (await certificateSettings()).managers;
}
export const managesClientEmails = async (u: { id: string } | null) => !!u && (await clientEmailManagers()).includes(u.id);

export async function requireClientEmailManager() {
  const u = await getCurrentUser();
  if (!u || !(await managesClientEmails(u))) notFound();
  return u;
}

// ---------- Reading ----------

type DbDay = {
  id: string;
  deal_id: string | null;
  batch_id: string | null;
  program_name: string;
  date: string;
  start_time: string;
  end_time: string;
  location: string | null;
  meeting_link: string | null;
  status: string;
  contact_name: string | null;
  contact_email: string | null;
  created_by: string | null;
  trainers: { full_name: string } | null;
};
const DAY = "id, deal_id, batch_id, program_name, date, start_time, end_time, location, meeting_link, status, contact_name, contact_email, created_by, trainers(full_name)";

export type Saved = {
  training_key: string;
  kind: ClientEmailKind;
  subject: string | null;
  body: string | null;
  approved_at: string | null;
  approved_by: string | null;
  approved_signature: string | null;
  send_to: string | null;
  send_on: string | null;
  sent_at: string | null;
  sent_to: string | null;
  by_hand: boolean;
  days_signature: string | null;
  notified_signature: string | null;
  reminded_on: string | null;
};
const SAVED = "training_key, kind, subject, body, approved_at, approved_by, approved_signature, send_to, send_on, sent_at, sent_to, by_hand, days_signature, notified_signature, reminded_on";

export type Training = {
  key: string;
  bookingId: string;
  dealId: string | null;
  batchId: string | null;
  client: string;
  program: string;
  needs: string | null;
  contactName: string;
  contactEmail: string;
  growth: { name: string; email: string } | null; // the Growth member who created it: in CC on every client email
  days: ClientDay[];
  confirmation: Saved | null;
  reminder: Saved | null;
};

// Test trainings show on a local server only, so the flow can be tried without touching a real one.
const hidden = (program: string) => process.env.NODE_ENV === "production" && /^qa\b/i.test(program.trim());

async function build(groups: DbDay[][]): Promise<Training[]> {
  const keys = groups.map((g) => trainingKey(g[0]));
  const dealIds = [...new Set(groups.map((g) => g[0].deal_id).filter((x): x is string => !!x))];
  const creatorIds = [...new Set(groups.map((g) => g[0].created_by).filter((x): x is string => !!x))];
  const [saved, deals, creators] = await Promise.all([
    keys.length ? fetchAll<Saved>((a, b) => db().from("client_emails").select(SAVED).in("training_key", keys).order("training_key").order("kind").range(a, b)) : { data: [] as Saved[], error: null },
    dealIds.length ? db().from("deals").select("id, company_name, client_needs, segment").in("id", dealIds) : { data: [] },
    creatorIds.length ? db().from("app_users").select("id, email, full_name, roles").in("id", creatorIds) : { data: [] },
  ]);
  // Never guess "not sent" from a failed read: that could send an email twice.
  if (saved.error) throw new Error("client_emails could not be read");
  type Deal = { id: string; company_name: string | null; client_needs: string | null; segment: string | null };
  const dealOf = new Map(((deals.data ?? []) as Deal[]).map((d) => [d.id, d]));
  // only while they are on the Growth team: someone who left has no roles
  type Creator = { id: string; email: string; full_name: string; roles: string[] | null };
  const growthOf = new Map(((creators.data ?? []) as Creator[]).filter((u) => u.roles?.includes("growth")).map((u) => [u.id, { name: u.full_name, email: u.email }]));
  return groups
    .map((g) => {
      const first = g[0];
      const key = trainingKey(first);
      const deal = first.deal_id ? dealOf.get(first.deal_id) : undefined;
      const row = (kind: ClientEmailKind) => saved.data.find((r) => r.training_key === key && r.kind === kind) ?? null;
      return {
        key,
        bookingId: first.id,
        dealId: first.deal_id,
        batchId: first.batch_id,
        client: deal?.company_name || first.program_name,
        program: first.program_name,
        needs: deal?.client_needs ?? null,
        contactName: g.find((d) => d.contact_name)?.contact_name ?? "",
        contactEmail: g.find((d) => d.contact_email)?.contact_email ?? "",
        growth: growthOf.get(first.created_by ?? "") ?? null,
        days: g.map((d) => ({ date: d.date, start_time: d.start_time, end_time: d.end_time, location: d.location, meeting_link: d.meeting_link, status: d.status, trainer: d.trainers?.full_name ?? null })),
        confirmation: row("confirmation"),
        reminder: row("reminder"),
        b2c: deal?.segment === "b2c",
      };
    })
    .filter((t) => !t.b2c);
}

const byDate = (a: DbDay, b: DbDay) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time);

// Trainings that haven't started, plus the running ones whose client was told the dates (they can still change).
export async function clientTrainings(today = todayISO()): Promise<Training[]> {
  const from = new Date(Date.parse(today) - 150 * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await fetchAll<DbDay>((a, b) => db().from("bookings").select(DAY).gte("date", from).order("id").range(a, b));
  if (error) throw new Error("bookings could not be read");
  const groups = new Map<string, DbDay[]>();
  for (const d of data) {
    if (DEAD.includes(d.status) || hidden(d.program_name)) continue;
    groups.set(trainingKey(d), [...(groups.get(trainingKey(d)) ?? []), d]);
  }
  const live = [...groups.values()].map((g) => g.sort(byDate)).filter((g) => g[g.length - 1].date >= today);
  return (await build(live)).filter((t) => t.days[0].date >= today || t.confirmation?.sent_at).sort((a, b) => a.days[0].date.localeCompare(b.days[0].date));
}

// One training, from any of its days.
export async function clientTraining(bookingId: string): Promise<Training | null> {
  const { data: d } = await db().from("bookings").select("id, deal_id, batch_id").eq("id", bookingId).maybeSingle();
  const day = d as Pick<DbDay, "id" | "deal_id" | "batch_id"> | null;
  if (!day) return null;
  const q = db().from("bookings").select(DAY);
  const { data } = await (day.deal_id ? q.eq("deal_id", day.deal_id) : day.batch_id ? q.eq("batch_id", day.batch_id) : q.eq("id", day.id));
  const live = ((data ?? []) as unknown as DbDay[]).filter((x) => !DEAD.includes(x.status)).sort(byDate);
  return live.length ? ((await build([live]))[0] ?? null) : null;
}

export const stageOf = (t: Training, kind: ClientEmailKind, today = todayISO()): Stage => (kind === "confirmation" ? confirmationStage({ ...t, today }) : reminderStage({ ...t, today }));
const wasTold = (t: Training) => !!t.confirmation?.sent_at;

// The email as it would go now: the text last saved for these same dates, else freshly written.
export function emailFor(t: Training, kind: ClientEmailKind) {
  const saved = t[kind];
  const changed = kind === "confirmation" && wasTold(t);
  const fresh = kind === "confirmation" ? confirmationDraft(t, changed) : reminderDraft(t);
  const keep = !!saved?.subject && !!saved.body && saved.approved_signature === daysSignature(t.days);
  return { subject: keep ? saved.subject! : fresh.subject, body: keep ? saved.body! : fresh.body, heading: headingOf(kind, changed) };
}

// ---------- Approving and sending ----------

type Text = { subject: string; body: string; to: string };

// Why it can't be approved or sent now, or null.
export function refusal(t: Training, kind: ClientEmailKind, to: string, today = todayISO()) {
  const stage = stageOf(t, kind, today);
  if (stage === "sent") return "This email was already sent to the client.";
  if (kind === "reminder" && t.days[0].date <= today) return "This training has already started.";
  if (kind === "reminder" && !wasTold(t)) return "Send the dates confirmation first.";
  if (t.days[t.days.length - 1].date < today) return "This training is over.";
  const missing = blockers(kind, { days: t.days, contactEmail: to });
  return missing.length ? `Still missing: ${missing.join(", ")}.` : null;
}

export async function approveClientEmail(t: Training, kind: ClientEmailKind, text: Text, by: string, sendOn: string) {
  const now = new Date().toISOString();
  const { error } = await db()
    .from("client_emails")
    .upsert({ training_key: t.key, kind, subject: text.subject, body: text.body, approved_at: now, approved_by: by, approved_signature: daysSignature(t.days), send_to: text.to, send_on: sendOn, updated_by: by, updated_at: now }, { onConflict: "training_key,kind" });
  return !error;
}

// In CC: whoever approved it and the Growth member who created the training. Read when it goes out, so an email approved earlier has it too.
const ccOf = (t: Training, sender: { email: string }) => [...new Set([sender.email, ...(t.growth ? [t.growth.email] : [])].map((e) => e.toLowerCase()))].join(", ");

// Sends it once. The row is claimed first, so a second click or an overlapping run can't send it again; a failed
// send gives the claim back.
export async function sendClientEmail(t: Training, kind: ClientEmailKind, text: Text, sender: { id: string; email: string }): Promise<"sent" | "taken" | "failed"> {
  const heading = headingOf(kind, kind === "confirmation" && wasTold(t));
  const before = t[kind];
  const now = new Date().toISOString();
  if (!before) await db().from("client_emails").upsert({ training_key: t.key, kind }, { onConflict: "training_key,kind", ignoreDuplicates: true });
  const { data: claimed } = await db()
    .from("client_emails")
    .update({ subject: text.subject, body: text.body, approved_at: null, approved_signature: daysSignature(t.days), sent_at: now, sent_to: text.to, by_hand: false, days_signature: daysSignature(t.days), updated_by: sender.id, updated_at: now })
    .eq("training_key", t.key)
    .eq("kind", kind)
    .filter("sent_at", before?.sent_at ? "eq" : "is", before?.sent_at ?? null)
    .select("training_key");
  if (!claimed?.length) return "taken";
  const ok = await sendEmail(text.to, text.subject, clientEmailHtml(text.body, heading), [], { cc: ccOf(t, sender), replyTo: sender.email, noRetry: true });
  if (!ok) {
    await db()
      .from("client_emails")
      .update({ sent_at: before?.sent_at ?? null, sent_to: before?.sent_to ?? null, by_hand: before?.by_hand ?? false, days_signature: before?.days_signature ?? null })
      .eq("training_key", t.key)
      .eq("kind", kind)
      .eq("sent_at", now);
    return "failed";
  }
  await audit(sender.id, "client_email_sent", t.bookingId, { kind, to: text.to, updated: wasTold(t) && kind === "confirmation" });
  return "sent";
}

// ---------- Alerts ----------

const datesText = (t: Training) => {
  const f = (d: string) => fmtDate(d, { weekday: "short", day: "numeric", month: "short" });
  return t.days.map((d) => f(d.date)).join(", ");
};
const recipients = async () => Promise.all((await clientEmailManagers()).map((id) => staffById(id)));

// "Ready to send": the email exactly as the client will get it, with the page to confirm it, edit it or send it now.
// Once per set of dates. Returns true when it went out.
export async function alertReady(t: Training, kind: ClientEmailKind, today = todayISO()) {
  const stage = stageOf(t, kind, today);
  // the welcome waits for the trainers before it asks (a manager can still send it earlier from the page); once the
  // client was told the dates, the reminder asks even if a trainer hasn't answered
  const open = kind === "confirmation" ? t.days.some((d) => d.status !== "confirmed") : withoutTrainer(t.days) > 0;
  if (open || !["ready", "missing", "late", "changed"].includes(stage)) return false;
  const sig = daysSignature(t.days);
  const saved = t[kind];
  if (saved?.notified_signature === sig) return false;
  if (!saved) await db().from("client_emails").upsert({ training_key: t.key, kind }, { onConflict: "training_key,kind", ignoreDuplicates: true });
  const { data: claimed } = await db()
    .from("client_emails")
    .update({ notified_signature: sig })
    .eq("training_key", t.key)
    .eq("kind", kind)
    .filter("notified_signature", saved?.notified_signature ? "eq" : "is", saved?.notified_signature ?? null)
    .select("training_key");
  if (!claimed?.length) return false;

  const missing = blockers(kind, t);
  const mail = emailFor(t, kind);
  const changed = stage === "changed";
  const due = kind === "confirmation" ? sendBy(t.days[0].date) : null;
  const what = kind === "reminder" ? "The day-before reminder" : changed ? "The updated dates" : "The welcome email with the confirmed dates";
  const label = t.client === t.program ? t.client : `${t.client} — ${t.program}`;
  const on = autoSendOn(kind, t.days[0].date, today, nowTimeCairo());
  await notify(await recipients(), {
    title: `${missing.length ? "Missing info for the client email" : "Client email ready"}: ${label}`,
    body: missing.length ? `Add ${missing.join(", ")}.` : `${KIND_LABEL[kind]}. Read it, then confirm or send it now.`,
    link: clientEmailPath(t.bookingId, kind),
    email: {
      subject: `${missing.length ? "Action needed: missing info for the client email" : changed ? "Dates changed: updated client email ready" : `Ready to send: ${kind === "reminder" ? "training reminder" : "dates confirmation"}`} — ${label}`,
      heading: missing.length ? "The client email needs one more thing" : `${what} ${changed ? "are" : "is"} ready`,
      intro: missing.length
        ? `${what} for <b>${esc(t.client)}</b> can't be sent yet. Missing: <b>${esc(missing.join(", "))}</b>.`
        : `${what} for <b>${esc(t.client)}</b> ${changed ? "are" : "is"} below, exactly as the client will get it. Nothing is sent until you confirm.`,
      rows: [
        ["Training", esc(t.program)],
        ["Dates", esc(datesText(t))],
        ["To", t.contactEmail ? `${esc(t.contactName)} · ${esc(t.contactEmail)}` : "<i>No client contact yet</i>"],
        ...(due && !changed ? ([["Send by", esc(fmtDate(due < today ? today : due, { weekday: "long", day: "numeric", month: "long" }))]] as [string, string][]) : []),
      ],
      extra: `<div style="border:1px solid #BFDBFE;border-radius:10px;padding:16px 18px;margin-bottom:18px;font-size:14px;line-height:1.6;color:#33415C"><div style="font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#2563EB;font-weight:600;margin-bottom:6px">Preview</div><div style="font-weight:700;color:#0B1E3A;margin-bottom:12px">${esc(mail.subject)}</div>${clientEmailBlocks(mail.body)}</div>`,
      next: missing.length
        ? ["Open it and add what's missing. You can then confirm it or send it now."]
        : [
            `<b>Confirm</b>: the system sends it on its own ${on ? `on ${esc(fmtDate(on, { weekday: "long", day: "numeric", month: "long" }))} at about 9 AM` : "right away"}.`,
            "<b>Send now</b>: it goes to the client at once.",
            "You can edit the text before either.",
          ],
      button: missing.length ? "Add what's missing" : "Review and confirm",
    },
  });
  return true;
}

// After a trainer confirms: when that was the last open day, the confirmation is ready to approve.
export async function alertIfReady(bookingId: string) {
  try {
    const t = await clientTraining(bookingId);
    if (t && !/^qa\b/i.test(t.program.trim())) await alertReady(t, "confirmation");
  } catch (e) {
    console.error("[client emails]", e instanceof Error ? e.message : e);
  }
}

// ---------- The daily job ----------

// Sends what was approved, alerts about what became ready, and reminds once a day about what is close to its deadline.
export async function runClientEmails(today = todayISO()) {
  const out = { sent: 0, failed: 0, ready: 0, nudged: 0 };
  const nudge: { t: Training; kind: ClientEmailKind; stage: Stage }[] = [];
  for (const t of await clientTrainings(today)) {
    if (/^qa\b/i.test(t.program.trim())) continue;
    for (const kind of ["confirmation", "reminder"] as const) {
      const stage = stageOf(t, kind, today);
      const saved = t[kind];
      if (stage === "scheduled") {
        if (!saved?.send_on || saved.send_on > today) continue;
        const sender = await staffById(saved.approved_by);
        const to = saved.send_to ?? "";
        if (sender && !refusal(t, kind, to, today)) {
          const r = await sendClientEmail(t, kind, { ...emailFor(t, kind), to }, sender);
          if (r === "sent") {
            out.sent++;
            continue;
          }
          if (r === "taken") continue;
          out.failed++;
        }
        // approved but it couldn't go (Gmail refused it, or the link is gone): back to whoever manages them
        await db().from("client_emails").update({ approved_at: null }).eq("training_key", t.key).eq("kind", kind);
        nudge.push({ t, kind, stage: "ready" });
        continue;
      }
      if (await alertReady(t, kind, today)) {
        out.ready++;
        continue;
      }
      if (needsNudge(kind, stage, daysUntil(today, t.days[0].date))) nudge.push({ t, kind, stage });
    }
  }
  out.nudged = await sendNudge(nudge, today);
  return out;
}

// One email a day listing every client email that still needs a person.
async function sendNudge(items: { t: Training; kind: ClientEmailKind; stage: Stage }[], today: string) {
  const mine: typeof items = [];
  for (const i of items) {
    const saved = i.t[i.kind];
    if (saved?.reminded_on === today) continue;
    if (!saved) await db().from("client_emails").upsert({ training_key: i.t.key, kind: i.kind }, { onConflict: "training_key,kind", ignoreDuplicates: true });
    const { data: claimed } = await db()
      .from("client_emails")
      .update({ reminded_on: today })
      .eq("training_key", i.t.key)
      .eq("kind", i.kind)
      .filter("reminded_on", saved?.reminded_on ? "eq" : "is", saved?.reminded_on ?? null)
      .select("training_key");
    if (claimed?.length) mine.push(i);
  }
  if (!mine.length) return 0;
  const n = mine.length;
  const lines = mine.map(({ t, kind, stage }) => {
    const missing = blockers(kind, t);
    const late = kind === "confirmation" && today > sendBy(t.days[0].date);
    const state = missing.length ? `Missing ${missing.join(", ")}` : stage === "changed" ? "The dates changed since the client was told" : `Waiting for you to confirm or send it${unanswered(t.days) ? " (the trainer hasn't confirmed yet)" : ""}`;
    return [t.client, `${esc(KIND_LABEL[kind])} · starts ${esc(fmtDate(t.days[0].date, { weekday: "short", day: "numeric", month: "short" }))}${late ? ` · <span style="color:#B91C1C">late</span>` : ""}<br><span style="font-weight:400;color:#5E6B82">${esc(state)}</span>`] as [string, string];
  });
  await notify(await recipients(), {
    title: `${n} client ${n === 1 ? "email needs" : "emails need"} you`,
    body: mine.map((i) => i.t.client).join(", "),
    link: n === 1 ? clientEmailPath(mine[0].t.bookingId, mine[0].kind) : PAGE,
    email: {
      subject: `Action needed: ${n === 1 ? `the client email for ${mine[0].t.client} hasn't been sent` : `${n} client emails haven't been sent`}`,
      heading: n === 1 ? "A client email still needs you" : `${n} client emails still need you`,
      intro: "The client should have the confirmed dates at least 3 days before the first day, and a reminder the day before it. These haven't gone out yet.",
      rows: lines,
      next: ["Open the page, read the email, then confirm it or send it now.", "If you already told the client yourself, tick the box and the reminders stop."],
      button: "Open client confirmations",
    },
  });
  return n;
}
