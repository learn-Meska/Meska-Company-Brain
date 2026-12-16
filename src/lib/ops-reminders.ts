import { emailLayout, esc } from "@/lib/email";
import { fmtTime } from "@/lib/format";

// The 11 AM operations reminders (route /api/cron/ops-reminders): training days and B2C sessions with no trainer,
// and past ones with no session audio for the transcripts. Pure, so it is tested without a database.

export type OpsItem = { kind: "b2b" | "b2c"; id: string; date: string; start: string; end: string; title: string; client: string | null; trainer: string | null };

export const OPS_REMINDERS = { to: ["mahmoudagami@meska.ai"], cc: ["amrkhattab@meska.ai"], audio_days: 10 };

// Sent once a day, in the 11 o'clock hour Cairo time (pg_cron calls at 08:00 and 09:00 UTC for summer and winter time).
export const isOpsHour = (cairoTime: string) => cairoTime.startsWith("11:");

// The days to check for audio: from `days` ago up to yesterday (a session counts once a day has passed).
export function audioWindow(today: string, days: number) {
  const back = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  return { from: back(Math.max(1, days)), to: back(1) };
}

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const hrefOf = (site: string, i: OpsItem) => `${site}/${i.kind === "b2b" ? "bookings" : "b2c"}/${i.id}`;
const sorted = (items: OpsItem[]) => [...items].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));

function table(items: OpsItem[], site: string, showTrainer: boolean) {
  const th = (t: string) => `<th align="left" style="padding:8px 10px;background:#0B1E3A;color:#fff;font-size:11px;text-transform:uppercase;letter-spacing:1px">${t}</th>`;
  const td = (v: string, i: number) => `<td style="padding:8px 10px;font-size:13px;color:#1A2436;border-top:1px solid #E1E7F1;vertical-align:top${i % 2 ? ";background:#F6F9FF" : ""}">${v}</td>`;
  const rows = sorted(items).map((x, i) =>
    `<tr>${td(`<b>${esc(dateLabel(x.date))}</b><br><span style="color:#5E6B82">${esc(fmtTime(x.start))} – ${esc(fmtTime(x.end))}</span>`, i)}${td(`<a href="${esc(hrefOf(site, x))}" style="color:#2563EB;text-decoration:none;font-weight:600">${esc(x.title)}</a>${x.client ? `<br><span style="color:#5E6B82">${esc(x.client)}</span>` : ""}`, i)}${td(x.kind === "b2b" ? "B2B" : "B2C", i)}${showTrainer ? td(esc(x.trainer ?? "—"), i) : ""}</tr>`,
  ).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E1E7F1;border-radius:10px;border-collapse:separate;overflow:hidden;margin-bottom:18px"><tr>${th("Date")}${th("Training")}${th("Type")}${showTrainer ? th("Trainer") : ""}</tr>${rows}</table>`;
}

export function unassignedEmail(items: OpsItem[], site: string) {
  const n = items.length;
  const first = sorted(items)[0];
  return {
    subject: `Reminder: ${n} upcoming ${n === 1 ? "session has" : "sessions have"} no trainer (nearest ${dateLabel(first.date)})`,
    html: emailLayout({
      greeting: "Hello Mahmoud,",
      heading: `${n} upcoming ${n === 1 ? "session needs" : "sessions need"} a trainer`,
      intro: `As of this morning, ${n === 1 ? "this upcoming training session has" : "these upcoming training sessions have"} no trainer assigned in the system.`,
      extra: table(items, site, false),
      next: ["Assign a trainer to each session, starting with the nearest dates.", "Open a session from the table to assign its trainer."],
      button: { label: "Open the dashboard", url: `${site}/dashboard?stage=needs_trainer` },
      footnote: "This reminder is sent every day at 11 AM Cairo time while any upcoming session has no trainer.",
    }),
  };
}

export function missingAudioEmail(items: OpsItem[], site: string, days: number) {
  const n = items.length;
  return {
    subject: `Reminder: ${n} past ${n === 1 ? "session has" : "sessions have"} no audio for transcription`,
    html: emailLayout({
      greeting: "Hello Mahmoud,",
      heading: `${n} ${n === 1 ? "session is" : "sessions are"} missing audio`,
      intro: `${n === 1 ? "This training session" : "These training sessions"} from the last ${days} days ended more than a day ago, and no session audio has been uploaded yet, so no transcript can be produced.`,
      extra: table(items, site, true),
      next: ["Get the recording from the trainer and upload it on the session's page.", "Audio uploaded before 5 PM is transcribed the same day."],
      button: { label: "Open Transcripts", url: `${site}/transcripts` },
      footnote: "This reminder is sent every day at 11 AM Cairo time while any recent session is missing its audio.",
    }),
  };
}
