import { emailLayout, esc } from "@/lib/email";
import { fmtDate, fmtTime } from "@/lib/format";

// The Thursday reminder: every trainer gets one email listing what they deliver, co-facilitate or shadow from
// Friday to the next Thursday (pure: built from rows, no database). Only trainers with at least one session.

export type ScheduleItem = {
  kind: "b2b" | "b2c";
  date: string; // YYYY-MM-DD
  start: string; // HH:MM[:SS]
  end: string;
  title: string; // "EBI – Investment Banking Teams — Day 2" or "AI Copilot Diploma W16 — Session 3"
  client?: string | null; // the company, for the trainer of a B2B day only
  where: string | null;
  link?: string | null;
  role: "trainer" | "cofacilitator" | "shadower";
  status: string; // confirmed | awaiting_trainer
  with?: string[]; // the others on the day ("Co-facilitator: Sara", "Trainer: Hesham")
};

export const SCHEDULE_CC = ["amrkhattab@meska.ai"];

// Friday to Thursday of the week after `today` (sent on Thursday, it covers tomorrow to a week from today).
export function nextWeek(today: string) {
  const d = new Date(`${today}T00:00:00Z`);
  const toFriday = ((5 - d.getUTCDay() + 7) % 7) || 7;
  const iso = (n: number) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  return { from: iso(toFriday), to: iso(toFriday + 6) };
}

const ROLE = { trainer: "Trainer", cofacilitator: "Co-facilitator", shadower: "Shadower" } as const;
const day = (d: string) => fmtDate(d, { weekday: "short", day: "numeric", month: "short" });
const range = (w: { from: string; to: string }) => `${day(w.from)} – ${day(w.to)}`;
const sortKey = (i: ScheduleItem) => `${i.date} ${i.start}`;

export function weeklySchedule(name: string, items: ScheduleItem[], week: { from: string; to: string }, site: string) {
  const list = [...items].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const n = list.length;
  const waiting = list.filter((i) => i.role === "trainer" && i.status !== "confirmed").length;
  const subject = `Your trainings next week (${range(week)}): ${n} session${n === 1 ? "" : "s"}${waiting ? `, ${waiting} to confirm` : ""}`;
  const cards = list
    .map((i) => {
      const badge =
        i.role === "trainer"
          ? i.status === "confirmed"
            ? `<span style="background:#DCFCE7;color:#0E7C55;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600">Confirmed</span>`
            : `<span style="background:#FEF3C7;color:#92400E;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600">Please confirm</span>`
          : `<span style="background:#EFF6FF;color:#1D4ED8;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600">${ROLE[i.role]}</span>`;
      const lines = [
        `${esc(fmtDate(i.date, { weekday: "long", day: "numeric", month: "long" }))} · ${fmtTime(i.start)} – ${fmtTime(i.end)}`,
        `Location: ${esc(i.where || "To be confirmed")}`,
        ...(i.link ? [`Zoom: <a href="${esc(i.link)}">${esc(i.link)}</a>`] : []),
        ...(i.client ? [`Client: ${esc(i.client)}`] : []),
        `${i.kind === "b2b" ? "Corporate training" : "B2C course"} · your role: ${ROLE[i.role]}`,
        ...(i.with ?? []).map(esc),
      ];
      return `<div style="border:1px solid #E1E7F1;border-left:4px solid #2563EB;border-radius:0 10px 10px 0;padding:12px 14px;margin-bottom:10px">
<div style="font-size:14.5px;font-weight:700;color:#0B1E3A;margin-bottom:4px">${esc(i.title)} &nbsp;${badge}</div>
${lines.map((l) => `<div style="font-size:13px;color:#33415C;line-height:1.6">${l}</div>`).join("")}</div>`;
    })
    .join("");
  const html = emailLayout({
    greeting: `Dear ${name.split(" ")[0]},`,
    heading: `Your schedule for next week: ${range(week)}`,
    intro: `Here ${n === 1 ? "is the session" : `are the ${n} sessions`} you have with Meska from <b>${esc(fmtDate(week.from, { weekday: "long", day: "numeric", month: "long" }))}</b> to <b>${esc(fmtDate(week.to, { weekday: "long", day: "numeric", month: "long" }))}</b>.`,
    extra: cards,
    next: [
      ...(waiting ? [`<b>${waiting === 1 ? "One session is" : `${waiting} sessions are`} still waiting for your confirmation.</b> Please open it in the system and confirm, or decline with a short reason.`] : []),
      "Check the time and location of each session, and prepare your materials in advance.",
      "If anything is wrong or you can't attend, tell Training Excellence as soon as possible.",
    ],
    button: { label: "Open my calendar", url: `${site}/me/calendar` },
    footnote: "This reminder is sent every Thursday.",
  });
  return { subject, html };
}
