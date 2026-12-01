import "server-only";
import { esc } from "./email";
import type { QuestionSummary } from "./feedback-form";

const list = (items: string[]) =>
  items.length
    ? `<ul style="margin:6px 0 0;padding-left:18px">${items.map((c) => `<li style="margin:0 0 6px;font-size:13.5px;line-height:1.5">“${esc(c)}”</li>`).join("")}</ul>`
    : `<p style="margin:6px 0 0;font-size:13px;color:#97A3B8">No comments.</p>`;

// One question of the form, summed up for the email.
export function questionHtml(q: QuestionSummary) {
  const head = `<div style="font-size:13px;font-weight:600;color:#1E3A8A;margin:0 0 6px">${esc(q.label)} <span style="font-weight:400;color:#5E6B82">· ${q.answered} ${q.answered === 1 ? "answer" : "answers"}</span></div>`;
  let body = "";
  if (q.type === "yes_no") body = `<div style="font-size:20px;font-weight:700;color:#1E3A8A">${q.yesPercent != null ? `${q.yesPercent}% yes` : "—"}</div>`;
  else if (q.type === "rating") body = `<div style="font-size:20px;font-weight:700;color:#1E3A8A">${q.average ?? "—"} <span style="font-size:12px;font-weight:400;color:#5E6B82">/ 5</span></div>`;
  else if (q.type === "choice") body = (q.choices ?? []).map((c) => `<div style="font-size:13px;color:#33415C">${esc(c.option)}: <b>${c.count}</b></div>`).join("");
  else body = list(q.texts ?? []);
  return `<div style="margin:0 0 16px;padding:12px 14px;border:1px solid #E1E7F1;border-radius:12px">${head}${body}</div>`;
}
