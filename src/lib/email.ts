import "server-only";
import nodemailer from "nodemailer";
import { db } from "./supabase";
import { EMAIL_LOGO_PNG_BASE64 } from "./email-logo";

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

function mailer() {
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return null;
  transport ??= nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });
  return transport;
}

// Builds every link in emails. A SITE_URL pointing at the Vercel dashboard (vercel.com/<team>) instead of the
// app sends people to a 404, so it is ignored in favour of the deployment's own production address.
export function siteUrl() {
  const set = (process.env.SITE_URL ?? "").trim().replace(/\/$/, "");
  if (set && !/^https?:\/\/(www\.)?vercel\.com(\/|$)/i.test(set)) return set;
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return prod ? `https://${prod.replace(/\/$/, "")}` : "http://localhost:3000";
}

export type Attachment = { filename: string; content: string | Buffer; contentType: string };

// Every email is recorded in email_outbox; without Gmail credentials it stays "queued" so nothing is lost.
// Resolves to false only when Gmail rejected it (a queued message is not a failure).
// cc (one or more addresses, comma-separated) and replyTo: for emails to people outside Meska (a client), so colleagues are copied and one sees the replies.
// noRetry: a failed send is reported to the caller, who sends again, so the scheduled retry must leave it alone.
export type MailOptions = { cc?: string; replyTo?: string; noRetry?: boolean };

export async function sendEmail(to: string, subject: string, html: string, extra: Attachment[] = [], opts: MailOptions = {}): Promise<boolean> {
  const { data } = await db().from("email_outbox").insert({ to_email: to, subject, html }).select("id").single();
  const id = (data as { id: string } | null)?.id;
  const t = mailer();
  if (!t) {
    console.log(`[email not sent: Gmail not configured] to=${to} subject="${subject}"`);
    return true;
  }
  try {
    await deliver(t, to, subject, html, extra, opts);
    if (id) await db().from("email_outbox").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", id);
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[email failed]", msg);
    if (id) await db().from("email_outbox").update({ status: "failed", error: `[attempt ${opts.noRetry ? MAX_ATTEMPTS : 1}] ${msg}` }).eq("id", id);
    return false;
  }
}

function deliver(t: NonNullable<ReturnType<typeof mailer>>, to: string, subject: string, html: string, extra: Attachment[] = [], opts: MailOptions = {}) {
  return t.sendMail({
    from: `"${process.env.MAIL_FROM_NAME ?? "Meska AI"}" <${process.env.GMAIL_USER}>`,
    to,
    ...(opts.cc ? { cc: opts.cc } : {}),
    ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
    subject,
    html,
    attachments: [
      ...(html.includes("cid:meska-logo")
        ? [{ filename: "meska-logo.png", content: Buffer.from(EMAIL_LOGO_PNG_BASE64, "base64"), contentType: "image/png", cid: "meska-logo" }]
        : []),
      ...extra,
    ],
  });
}

// Re-sends emails Gmail rejected in the last 2 days, up to 3 attempts each (run by the scheduled jobs).
// Only the message is retried: bell notifications were created once and aren't repeated.
// Attachments (calendar invites) aren't stored, so a retried message goes without them; the trainer
// can still add the training from its page.
const MAX_ATTEMPTS = 3;
export async function retryFailedEmails() {
  const t = mailer();
  if (!t) return 0;
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const { data } = await db().from("email_outbox").select("id, to_email, subject, html, error").eq("status", "failed").gte("created_at", since).limit(50);
  let sent = 0;
  for (const row of (data ?? []) as { id: string; to_email: string; subject: string; html: string; error: string | null }[]) {
    const attempt = Number(row.error?.match(/^\[attempt (\d+)\]/)?.[1] ?? 1);
    if (attempt >= MAX_ATTEMPTS) continue;
    // claim it so an overlapping run doesn't send it too
    const { data: claimed } = await db().from("email_outbox").update({ status: "retrying" }).eq("id", row.id).eq("status", "failed").select("id");
    if (!claimed?.length) continue;
    try {
      await deliver(t, row.to_email, row.subject, row.html);
      await db().from("email_outbox").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", row.id);
      sent++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db().from("email_outbox").update({ status: "failed", error: `[attempt ${attempt + 1}] ${msg}` }).eq("id", row.id);
    }
  }
  return sent;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export type EmailRow = [label: string, value: string];

// The steps of a training, shown as a tracker at the top of every training email so the reader sees where it stands.
export const TRAINING_STEPS = [
  ["requested", "Requested"],
  ["assigned", "Trainer assigned"],
  ["confirmed", "Trainer confirmed"],
  ["content", "Content ready"],
  ["delivered", "Delivered"],
] as const;
export type TrainingStep = (typeof TRAINING_STEPS)[number][0];

function stepTracker(step: TrainingStep) {
  const at = TRAINING_STEPS.findIndex(([k]) => k === step);
  const cells = TRAINING_STEPS.map(([, label], i) => {
    const done = i < at;
    const now = i === at;
    const dot = now ? "background:#2563EB;color:#fff" : done ? "background:#DCFCE7;color:#0E7C55" : "background:#EEF2F8;color:#97A3B8";
    return `<td align="center" style="padding:0 2px;vertical-align:top;width:20%"><div style="display:inline-block;width:24px;height:24px;line-height:24px;border-radius:999px;font-size:12px;font-weight:700;${dot}">${done ? "&#10003;" : i + 1}</div><div style="margin-top:4px;font-size:10.5px;line-height:1.3;${now ? "color:#1D4ED8;font-weight:700" : done ? "color:#0E7C55" : "color:#97A3B8"}">${label}</div></td>`;
  }).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;background:#F8FAFE;border:1px solid #E1E7F1;border-radius:10px;padding:10px 4px"><tr>${cells}</tr></table>`;
}

// One branded layout for every message the system sends.
export function emailLayout(opts: {
  greeting: string;
  // a one-line headline of what happened, above the intro
  heading?: string;
  // where the training stands now, shown as a step tracker
  step?: TrainingStep;
  intro: string;
  rows?: EmailRow[];
  content?: string;
  // the label above `content` (default "Content to be delivered")
  contentLabel?: string;
  extra?: string;
  // what happens next / what the reader needs to do (HTML allowed; callers escape their data)
  next?: string[];
  button?: { label: string; url: string };
  footnote?: string;
}) {
  const rows = (opts.rows ?? [])
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 12px;color:#5E6B82;font-size:13px;width:140px;vertical-align:top;border-top:1px solid #E1E7F1">${esc(k)}</td><td style="padding:8px 12px;color:#1A2436;font-size:14px;font-weight:600;border-top:1px solid #E1E7F1">${v}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#F5F7FC;font-family:Poppins,Segoe UI,Arial,sans-serif;color:#1F2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F7FC;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #E1E7F1">
<tr><td style="background:linear-gradient(150deg,#0B1E3A,#14315E 45%,#1D4ED8);padding:22px 28px;color:#fff">
<img src="cid:meska-logo" alt="Meska AI" width="150" style="display:block;height:auto;border:0;margin-bottom:14px">
<div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#93C5FD;font-weight:500">Programs, Learning &amp; Delivery</div>
<div style="font-size:20px;font-weight:700;margin-top:4px">Meska Company Brain</div></td></tr>
<tr><td style="padding:26px 28px">
${opts.step ? stepTracker(opts.step) : ""}
${opts.heading ? `<div style="margin:0 0 10px;font-size:18px;font-weight:700;color:#0B1E3A;line-height:1.35">${esc(opts.heading)}</div>` : ""}
<p style="margin:0 0 12px;font-size:15px">${esc(opts.greeting)}</p>
<p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#33415C">${opts.intro}</p>
${rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E1E7F1;border-radius:10px;border-collapse:separate;margin-bottom:18px">${rows}</table>` : ""}
${opts.content ? `<div style="background:linear-gradient(120deg,#EFF6FF,#DBEAFE);border-left:4px solid #2563EB;border-radius:0 10px 10px 0;padding:14px 16px;margin-bottom:18px"><div style="font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#2563EB;font-weight:600;margin-bottom:6px">${esc(opts.contentLabel ?? "Content to be delivered")}</div><div style="font-size:14px;line-height:1.65;white-space:pre-wrap">${esc(opts.content)}</div></div>` : ""}
${opts.extra ?? ""}
${opts.next?.length ? `<div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:12px 16px;margin-bottom:18px"><div style="font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#92400E;font-weight:700;margin-bottom:6px">What happens next</div><ul style="margin:0;padding-left:18px;font-size:13.5px;line-height:1.6;color:#33415C">${opts.next.map((n) => `<li style="margin:2px 0">${n}</li>`).join("")}</ul></div>` : ""}
${opts.button ? `<p style="margin:6px 0 18px"><a href="${opts.button.url}" style="display:inline-block;background:#2563EB;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;font-size:14px">${esc(opts.button.label)}</a></p>` : ""}
${opts.footnote ? `<p style="margin:0;font-size:12.5px;color:#5E6B82;line-height:1.6">${opts.footnote}</p>` : ""}
</td></tr>
<tr><td style="padding:16px 28px;background:#F5F7FC;font-size:11.5px;color:#97A3B8">Sent by Meska Company Brain.<br>© 2026 Meska AI — Confidential</td></tr>
</table></td></tr></table></body></html>`;
}

export { esc };
