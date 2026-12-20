import { emailLayout, esc } from "@/lib/email";

// The daily email that says which training days got a session transcript (pure: built from rows, no database).
export type TranscribedDay = {
  id: string; // the training day, or the B2C session
  b2cSession?: string; // a B2C session's name ("Session 3"); client is then its program and cohort
  client: string;
  program: string;
  dayNumber: number;
  date: string; // YYYY-MM-DD
  trainer: string | null;
  parts: number;
  minutes: number | null;
  replaced: boolean;
  note?: string; // a one-line English summary of what the session covered
};

export const REPORT_RECIPIENTS = ["amrkhattab@meska.ai", "mahmoudagami@meska.ai"];
export const NOTE_MAX = 400;

// Only plain one-line notes for known days are kept.
export function cleanNotes(raw: unknown, ids: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const id of ids) {
    const v = (raw as Record<string, unknown>)[id];
    if (typeof v === "string" && v.trim()) out[id] = v.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX);
  }
  return out;
}

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function transcriptsReport(days: TranscribedDay[], opts: { today: string; site: string }) {
  const when = dateLabel(opts.today);
  const month = opts.today.slice(0, 7);
  const button = { label: "Open Transcripts", url: `${opts.site}/transcripts?month=${month}` };
  if (days.length === 0) {
    return {
      subject: `Session transcripts – ${when}: no new recordings`,
      html: emailLayout({
        greeting: "Hello,",
        heading: "No new session recordings today",
        intro: "No new session audio was uploaded since the last run, so no transcripts were produced today.",
        button,
        footnote: "The transcription job runs every day at 5 PM Cairo time and picks up any audio uploaded to a training day or a B2C session.",
      }),
    };
  }
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date) || a.client.localeCompare(b.client) || a.dayNumber - b.dayNumber);
  const n = sorted.length;
  const b2c = sorted.filter((d) => d.b2cSession).length;
  const some = (k: number, what: string) => (k ? [`${k} ${what}${k === 1 ? "" : "s"}`] : []);
  const count = [...some(n - b2c, "training day"), ...some(b2c, "B2C session")].join(" and ");
  const replaced = sorted.filter((d) => d.replaced).length;
  const cards = sorted
    .map((d) => {
      const meta = [dateLabel(d.date), d.trainer ? `Trainer: ${esc(d.trainer)}` : "", `${d.parts} recording${d.parts === 1 ? "" : "s"}${d.minutes ? ` · ${d.minutes} min` : ""}`, d.replaced ? "Replaces the earlier transcript" : "New transcript"].filter(Boolean).join(" · ");
      return `<tr><td style="padding:12px 14px;border-top:1px solid #E1E7F1">
<div style="font-size:14px;font-weight:700;color:#0B1E3A">${esc(d.client)} — ${d.b2cSession ? esc(d.b2cSession) : `Day ${d.dayNumber}`}</div>
<div style="font-size:12.5px;color:#5E6B82;margin-top:2px">${d.b2cSession ? "B2C" : esc(d.program)}</div>
<div style="font-size:12px;color:#5E6B82;margin-top:4px">${meta}</div>
${d.note ? `<div style="font-size:13px;color:#33415C;line-height:1.55;margin-top:6px">${esc(d.note)}</div>` : ""}
<div style="margin-top:6px"><a href="${opts.site}/${d.b2cSession ? "b2c" : "bookings"}/${d.id}" style="font-size:12.5px;color:#2563EB;text-decoration:none;font-weight:600">${d.b2cSession ? "View session" : "View training day"} &rarr;</a></div>
</td></tr>`;
    })
    .join("");
  return {
    subject: `Session transcripts – ${when}: ${count} transcribed`,
    html: emailLayout({
      greeting: "Hello,",
      heading: `${count} transcribed today`,
      intro: `The session recordings below were transcribed and the transcript PDFs were added to each training day or B2C session${replaced ? ` (${replaced} replaced an earlier transcript)` : ""}. You can download them from the Transcripts page.`,
      extra: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E1E7F1;border-radius:10px;border-collapse:separate;margin-bottom:18px">${cards}</table>`,
      button,
      footnote: "Transcripts are produced automatically on a Meska device; the audio is not sent to any outside service. Names and technical terms may need a quick check.",
    }),
  };
}
