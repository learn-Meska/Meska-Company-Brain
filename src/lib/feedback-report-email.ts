import "server-only";
import { db } from "./supabase";
import { esc } from "./email";
import { summarize, type Response } from "./feedback";
import { questionHtml } from "./feedback-email-html";
import { newestAnswer, reportDue, safeFileName, sessionTitle } from "./feedback-report";
import { loadFeedbackSessions, reportUserIds } from "./feedback-sessions";
import { sessionWorkbook, XLSX_TYPE } from "./feedback-xlsx";
import { cairoStart, feedbackWindow, fmtDate, fmtTime } from "./format";
import { notify, usersWithRoles } from "./notify";
import { fmtNps } from "./survey";

const reportWindow = (s: { date: string; end_time: string; start_time: string }) => ({ ends: cairoStart(s.date, s.end_time), closes: feedbackWindow(s).closes });

// Emails each session's feedback (B2B and B2C) with its Excel file to the admins who turned this on (/feedback)
// and to Training Excellence ("Get emails" access, like their other messages), 30 minutes after the
// session ends, and again when later answers came in (reportDue). Returns how many sessions were sent.
export async function sendFeedbackReports(now = Date.now()) {
  const [admins, te, on] = await Promise.all([usersWithRoles("admin"), usersWithRoles("approver"), reportUserIds()]);
  // only people who are still company admins; the dashboard is theirs, so only their copy links to it
  const isAdmin = (id: string) => admins.some((a) => a.id === id);
  const toAdmins = admins.filter((a) => on.includes(a.id) || te.some((t) => t.id === a.id));
  const toTeam = te.filter((t) => !isAdmin(t.id));
  if (!toAdmins.length && !toTeam.length) return 0;
  const sessions = (await loadFeedbackSessions()) ?? [];
  let sent = 0;
  for (const s of sessions) {
    if (!reportDue(s, reportWindow(s), now)) continue;
    // Claim first, so overlapping runs don't both send it.
    const claim = db().from(s.kind === "b2b" ? "bookings" : "b2c_sessions").update({ feedback_emailed_at: newestAnswer(s) }).eq("id", s.id);
    const { data: claimed } = await (s.emailedAt ? claim.eq("feedback_emailed_at", s.emailedAt) : claim.is("feedback_emailed_at", null)).select("id");
    if (!claimed?.length) continue;
    const sum = summarize(s.responses as unknown as Response[]);
    const title = sessionTitle(s);
    const type = s.kind === "b2b" ? "B2B" : "B2C";
    const n = `${sum.count} ${sum.count === 1 ? "response" : "responses"}`;
    const message: Parameters<typeof notify>[1] = {
      title: `${type} feedback: ${title} (NPS ${fmtNps(sum.nps)})`,
      body: `${n} · NPS ${fmtNps(sum.nps)}`,
      email: {
        subject: `${s.emailedAt ? "Updated " : ""}${type} feedback: ${title}, ${fmtDate(s.date, { day: "numeric", month: "short", year: "numeric" })} (NPS ${fmtNps(sum.nps)})`,
        heading: s.emailedAt ? "More feedback came in for this session" : "The feedback for this session is in",
        intro: `<b>${n}</b>. Every answer is in the attached Excel file.`,
        rows: [
          ["Training", esc(s.client ? `${s.client} · ${s.program}` : s.program)],
          ["Session", `${esc(s.label)} (${type})`],
          ["Trainer", esc(s.trainerName ?? "—")],
          ["Date", `${esc(fmtDate(s.date))}, ${fmtTime(s.start_time)} – ${fmtTime(s.end_time)}`],
          ["NPS", `${fmtNps(sum.nps)} · ${sum.promoters} promoters, ${sum.passives} passives, ${sum.detractors} detractors`],
        ],
        extra: sum.questions.map(questionHtml).join(""),
        button: "Open in the dashboard",
        attachments: [{ filename: `${safeFileName(`Feedback - ${title} - ${s.date}`)}.xlsx`, content: await sessionWorkbook(s), contentType: XLSX_TYPE }],
      },
    };
    await notify(toAdmins, { ...message, link: `/feedback/${s.kind}/${s.id}` });
    await notify(toTeam, message);
    sent++;
  }
  return sent;
}
