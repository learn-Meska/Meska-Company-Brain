import "server-only";
import ExcelJS from "exceljs";
import { fmtDate } from "./format";
import { summarize, type Response } from "./feedback";
import { responseTable, sessionNps, sessionTitle, type FeedbackSession } from "./feedback-report";

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const TYPE_LABEL = { b2b: "B2B", b2c: "B2C" } as const;
const day = (d: string) => fmtDate(d, { day: "2-digit", month: "short", year: "numeric" });
const sentAt = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function headerRow(row: ExcelJS.Row) {
  row.eachCell((c) => {
    c.font = { name: "Poppins", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1E3A" } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  row.height = 34;
}
function finish(ws: ExcelJS.Worksheet, widths: number[]) {
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.eachRow((r, n) => {
    if (n > 1) r.eachCell((c) => { c.font = { name: "Poppins", size: 10, ...(c.font ?? {}) }; c.alignment = { vertical: "top", wrapText: true }; });
  });
}

const widthOf = (label: string) => (label.length > 30 ? 34 : 18);

// One session: a summary sheet and every answer sent.
export async function sessionWorkbook(s: FeedbackSession) {
  const wb = new ExcelJS.Workbook();
  const sum = summarize(s.responses as unknown as Response[]);
  const ws = wb.addWorksheet("Summary");
  ws.addRow(["Feedback", sessionTitle(s)]);
  headerRow(ws.getRow(1));
  ws.addRow(["Type", TYPE_LABEL[s.kind]]);
  ws.addRow(["Date", day(s.date)]);
  ws.addRow(["Trainer", s.trainerName ?? "—"]);
  ws.addRow(["Responses", sum.count]);
  ws.addRow(["NPS (−100 to 100)", sum.nps ?? "—"]);
  ws.addRow(["Promoters (9–10)", sum.promoters]);
  ws.addRow(["Passives (7–8)", sum.passives]);
  ws.addRow(["Detractors (0–6)", sum.detractors]);
  ws.addRow([]);
  for (const q of sum.questions) {
    if (q.type === "yes_no") ws.addRow([q.label, q.yesPercent == null ? "—" : `${q.yesPercent}% yes (${q.answered} answers)`]);
    else if (q.type === "rating") ws.addRow([q.label, q.average == null ? "—" : `${q.average} / 5 (${q.answered} answers)`]);
    else if (q.type === "choice") ws.addRow([q.label, (q.choices ?? []).map((c) => `${c.option}: ${c.count}`).join("\n")]);
    else ws.addRow([q.label, `${q.answered} written ${q.answered === 1 ? "answer" : "answers"} (see Responses)`]);
  }
  finish(ws, [52, 60]);
  const t = responseTable(s.responses);
  const rs = wb.addWorksheet("Responses", { views: [{ state: "frozen", ySplit: 1 }] });
  rs.addRow(["No.", "Sent (Cairo time)", ...t.columns]);
  headerRow(rs.getRow(1));
  t.rows.forEach((r, i) => rs.addRow([i + 1, sentAt(r.at), ...r.values]));
  finish(rs, [6, 20, ...t.columns.map(widthOf)]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Everything in view: one row per session, and one row per answer across them.
export async function allWorkbook(sessions: FeedbackSession[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sessions", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.addRow(["Type", "Date", "Training", "Session", "Trainer", "Responses", "NPS"]);
  headerRow(ws.getRow(1));
  for (const s of sessions) ws.addRow([TYPE_LABEL[s.kind], day(s.date), [s.client, s.program].filter(Boolean).join(" · "), s.label, s.trainerName ?? "—", s.responses.length, sessionNps(s) ?? "—"]);
  finish(ws, [8, 14, 46, 22, 24, 12, 8]);
  const rs = wb.addWorksheet("Responses", { views: [{ state: "frozen", ySplit: 1 }] });
  const t = responseTable(sessions.flatMap((s) => s.responses));
  const of = new Map(sessions.flatMap((s) => s.responses.map((r) => [r.id, s] as const)));
  rs.addRow(["Type", "Date", "Training", "Session", "Trainer", "Sent (Cairo time)", ...t.columns]);
  headerRow(rs.getRow(1));
  for (const r of t.rows) {
    const s = of.get(r.id)!;
    rs.addRow([TYPE_LABEL[s.kind], day(s.date), [s.client, s.program].filter(Boolean).join(" · "), s.label, s.trainerName ?? "—", sentAt(r.at), ...r.values]);
  }
  finish(rs, [8, 14, 46, 22, 24, 20, ...t.columns.map(widthOf)]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
