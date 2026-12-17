import { emailLayout, esc } from "@/lib/email";
import { fmtTime, hoursOverlap } from "@/lib/format";

// Overlap alerts: one person (trainer, co-facilitator or shadower) on two upcoming sessions, B2B or B2C, whose hours
// overlap on the same day. The database refuses this between two B2B days, but B2C sessions and B2C/B2B pairs are
// not checked there, so sendOverlapAlerts() (server-only src/lib/overlap-alert-job.ts) emails settings.overlap_alerts
// once per clash. Pure, tested in tests/overlap-alerts.test.ts.

export type OverlapSlot = {
  kind: "b2b" | "b2c";
  id: string;
  date: string;
  start: string;
  end: string;
  title: string;
  status: string;
  // a trainers.id, or "name:<lowercase name>" for a B2C trainer typed without a profile
  person: string;
  personName: string;
  role: "trainer" | "co-facilitator" | "shadower";
};

export type Clash = { key: string; person: string; personName: string; date: string; a: OverlapSlot; b: OverlapSlot };

export const OVERLAP_ALERTS = { to: ["amrkhattab@meska.ai"], cc: [] as string[] };

const order = (s: OverlapSlot) => `${s.start}|${s.kind}|${s.id}`;

// A clash's key changes when either session's date or hours change, so a moved session that still clashes is sent again.
const keyOf = (person: string, a: OverlapSlot, b: OverlapSlot) =>
  [person, a.date, ...[a, b].map((s) => `${s.kind}:${s.id}:${s.start.slice(0, 5)}-${s.end.slice(0, 5)}`)].join("|");

export function findClashes(slots: OverlapSlot[]): Clash[] {
  const byPersonDay = new Map<string, OverlapSlot[]>();
  for (const s of slots) {
    const k = `${s.person}|${s.date}`;
    byPersonDay.set(k, [...(byPersonDay.get(k) ?? []), s]);
  }
  const out: Clash[] = [];
  for (const list of byPersonDay.values()) {
    const sorted = [...list].sort((x, y) => order(x).localeCompare(order(y)));
    for (let i = 0; i < sorted.length; i++)
      for (let j = i + 1; j < sorted.length; j++) {
        const [a, b] = [sorted[i], sorted[j]];
        if (a.kind === b.kind && a.id === b.id) continue;
        if (!hoursOverlap(a.start, a.end, { start_time: b.start, end_time: b.end })) continue;
        out.push({ key: keyOf(a.person, a, b), person: a.person, personName: a.personName, date: a.date, a, b });
      }
  }
  return out.sort((x, y) => x.date.localeCompare(y.date) || x.personName.localeCompare(y.personName) || x.key.localeCompare(y.key));
}

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const STATUS: Record<string, string> = { confirmed: "Confirmed", awaiting_trainer: "Awaiting confirmation", needs_trainer: "Needs trainer", pending_approval: "Pending approval", scheduled: "Scheduled" };
const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string) => (a < b ? a : b);

function sessionCell(s: OverlapSlot, site: string) {
  const href = `${site}/${s.kind === "b2b" ? "bookings" : "b2c"}/${s.id}`;
  const role = s.role === "trainer" ? "" : ` · as ${s.role}`;
  return `<a href="${esc(href)}" style="color:#2563EB;text-decoration:none;font-weight:600">${esc(s.title)}</a><br><span style="color:#5E6B82">${s.kind === "b2b" ? "B2B" : "B2C"} · ${esc(fmtTime(s.start))} – ${esc(fmtTime(s.end))}${esc(role)} · ${esc(STATUS[s.status] ?? s.status)}</span>`;
}

export function overlapEmail(clashes: Clash[], site: string) {
  const n = clashes.length;
  const th = (t: string) => `<th align="left" style="padding:8px 10px;background:#0B1E3A;color:#fff;font-size:11px;text-transform:uppercase;letter-spacing:1px">${t}</th>`;
  const td = (v: string, i: number) => `<td style="padding:8px 10px;font-size:13px;color:#1A2436;border-top:1px solid #E1E7F1;vertical-align:top${i % 2 ? ";background:#F6F9FF" : ""}">${v}</td>`;
  const rows = clashes
    .map((c, i) => {
      const from = later(c.a.start, c.b.start).slice(0, 5);
      const to = earlier(c.a.end, c.b.end).slice(0, 5);
      return `<tr>${td(`<b>${esc(c.personName)}</b><br><span style="color:#5E6B82">${esc(dateLabel(c.date))}</span><br><span style="color:#B91C1C;font-weight:600">Overlap ${esc(fmtTime(from))} – ${esc(fmtTime(to))}</span>`, i)}${td(sessionCell(c.a, site), i)}${td(sessionCell(c.b, site), i)}</tr>`;
    })
    .join("");
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E1E7F1;border-radius:10px;border-collapse:separate;overflow:hidden;margin-bottom:18px"><tr>${th("Trainer & day")}${th("Session 1")}${th("Session 2")}</tr>${rows}</table>`;
  const first = clashes[0];
  return {
    subject: n === 1 ? `Action needed: ${first.personName} is booked on two sessions at the same time (${dateLabel(first.date)})` : `Action needed: ${n} trainer time clashes found`,
    html: emailLayout({
      greeting: "Hello,",
      heading: n === 1 ? "A trainer is booked on two sessions at the same time" : `${n} trainer time clashes found`,
      intro: `The system found ${n === 1 ? "an upcoming session that overlaps" : "upcoming sessions that overlap"} with another session of the same person on the same day.`,
      extra: table,
      next: ["Assign another trainer to one of the sessions, or move it to a different time.", "Open a session from the table to change it."],
      button: { label: "Open the calendar", url: `${site}/calendar` },
      footnote: "Sent once per clash, within 5 minutes of it appearing. If a clashing session's date or time changes and it still overlaps, you are told again.",
    }),
  };
}
