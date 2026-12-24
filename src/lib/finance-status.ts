// The Operations finance sheet as the system reads it: one row per training and month, with its price and where its
// payment stands. The sheet stays the source and is never written from here. scripts/finance-status.gs sends the month tabs;
// the rows are kept in settings.finance_snapshot. Pure rules, tested in tests/finance-status.test.ts.
import { emailLayout, esc } from "./email";

export type PayStatus = "collected" | "partial" | "so_issued" | "no_so" | "blank";
export type FinanceStatusRow = {
  month: string; // YYYY-MM, from the tab's name
  corporate: string;
  rate: number;
  days: number;
  total: number;
  category: string;
  status: PayStatus;
  pendingBy: string;
  note: string; // the finance comments
  updated: string; // Last Update Date, as typed
  growth: string;
  start: string | null;
  end: string | null;
};
export type Snapshot = { synced_at: string; rows: FinanceStatusRow[] };

export const FINANCE_SHEET = "https://docs.google.com/spreadsheets/d/1TmsC4KhTwidgBJjZYPekFPcL3GbhvF6RETPHbqYbY6A";
export const STATUS_TEXT: Record<PayStatus, string> = { collected: "Fully collected", partial: "Partially collected", so_issued: "SO issued", no_so: "SO not created", blank: "No status in the sheet" };
export const NEXT_STEP: Record<Exclude<PayStatus, "collected">, string> = { partial: "Collect the rest", so_issued: "Collect the payment", no_so: "Create the sales order", blank: "Fill in the status in the sheet" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const norm = (v: unknown) => String(v ?? "").trim();
const low = (v: unknown) => norm(v).toLowerCase();

// "December 2026" -> "2026-12"; any other tab (Template 2026, Clients Payment Status) is not a month
export function tabMonth(title: string) {
  const m = title.trim().match(/^([A-Za-z]+) (\d{4})$/);
  const i = m ? MONTHS.indexOf(m[1]) : -1;
  return i < 0 ? null : `${m![2]}-${String(i + 1).padStart(2, "0")}`;
}
export function amount(v: unknown) {
  const n = Number(norm(v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}
// "11-Nov-2026" -> "2026-11-11"
export function sheetDate(v: unknown) {
  const m = norm(v).match(/^(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ](\d{4})$/);
  const i = m ? MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === m[2].toLowerCase()) : -1;
  if (i < 0) return null;
  const iso = `${m![3]}-${String(i + 1).padStart(2, "0")}-${m![1].padStart(2, "0")}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : null;
}

function soStatus(v: string): PayStatus {
  if (v.includes("fully")) return "collected";
  if (v.includes("partial")) return "partial";
  if (v.includes("not created") || v.includes("not issued")) return "no_so";
  return v.includes("issued") ? "so_issued" : "blank";
}

// One month tab, as rows of cell text. Tabs up to September 2026 have a "PO Status" (the SO number, or "Not Issued") and
// Yes/No collected columns, of which the last is the one kept up to date; later tabs have an "SO Status".
export function readTab(title: string, values: unknown[][]): FinanceStatusRow[] {
  const month = tabMonth(title);
  const head = (values[0] ?? []).map(low);
  if (!month || head[1] !== "corporate") return [];
  const at = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const so = at("so status");
  const po = at("po status");
  const collected = head.lastIndexOf("collected amount");
  const cols = { rate: head.findIndex((h) => h.startsWith("daily rate")), days: at("number of days"), total: head.findIndex((h) => h.startsWith("total")), category: at("category"), pending: at("pending by"), updated: at("last update date"), growth: at("growth member"), start: at("start date"), end: at("end date") };
  const notes = head.flatMap((h, i) => (["comment", "comments", "comments-finance", "comment-finance"].includes(h) ? [i] : []));
  const out: FinanceStatusRow[] = [];
  for (const r of values.slice(1)) {
    if (low(r[2]).startsWith("average daily")) break; // the totals below the trainings
    const get = (i: number) => (i < 0 ? "" : norm(r[i]));
    const corporate = get(1);
    const total = amount(get(cols.total));
    if (!corporate || total <= 0) continue; // a cancelled training stays in the sheet with 0 days
    const poText = low(get(po));
    const yes = low(get(collected));
    const status: PayStatus = so >= 0 ? soStatus(low(get(so))) : yes === "yes" ? "collected" : poText.includes("not issued") ? "no_so" : poText ? "so_issued" : "blank";
    out.push({
      month, corporate, rate: amount(get(cols.rate)), days: amount(get(cols.days)), total, category: get(cols.category), status,
      pendingBy: get(cols.pending), note: notes.map(get).filter(Boolean).join(" · "), updated: get(cols.updated), growth: get(cols.growth), start: sheetDate(get(cols.start)), end: sheetDate(get(cols.end)),
    });
  }
  return out;
}

// What the sheet's script sends. An unreadable or empty sheet is an error, never "no trainings".
export function readSheet(body: unknown): { rows: FinanceStatusRow[] } | { error: string } {
  const tabs = (body as { tabs?: unknown } | null)?.tabs;
  if (!Array.isArray(tabs) || !tabs.length || tabs.length > 60) return { error: "Send the month tabs." };
  const rows: FinanceStatusRow[] = [];
  for (const t of tabs as { title?: unknown; values?: unknown }[]) {
    if (typeof t?.title !== "string" || !Array.isArray(t.values) || t.values.length > 500 || !t.values.every(Array.isArray)) return { error: "A tab isn't readable." };
    rows.push(...readTab(t.title, t.values as unknown[][]));
  }
  return rows.length ? { rows } : { error: "No trainings found in the month tabs." };
}

const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
// A row holds one month's days, so its money is due once the training ends or that month does, whichever is first.
export const dueOn = (r: Pick<FinanceStatusRow, "month" | "end">) => (r.end && r.end < monthEnd(r.month) ? r.end : monthEnd(r.month));

// June and July 2026 have no payment status in their tabs, so following up starts in August.
export const FOLLOW_FROM = "2026-08";
// A training on the calendar: its name and every day of it, sorted.
export type Batch = { name: string; dates: string[] };
// One training. `parts` are its rows in the sheet, one per month and oldest first; `due` is when the last of them is due,
// so `late` is negative while the training is still running.
export type Open = FinanceStatusRow & { parts: FinanceStatusRow[]; due: string; late: number };

const client = (r: { corporate: string }) => low(r.corporate).replace(/\s+/g, " ");
// The calendar has this row's days of the month in this batch.
function inBatch(r: FinanceStatusRow, b: Batch) {
  const name = low(b.name);
  const days = b.dates.filter((d) => d.startsWith(r.month));
  if (!days.length || days.length !== r.days || !(name.includes(client(r)) || client(r).includes(name))) return false;
  return (r.start === days[0] && r.end === days[days.length - 1]) || (r.start === b.dates[0] && r.end === b.dates[b.dates.length - 1]);
}
// Old rows with nothing in the sheet to join them by, which Amr confirmed are one batch (24 Dec 2026)
const CONFIRMED: { client: string; months: string[] }[] = [
  { client: "infinity pharma", months: ["2026-09", "2026-10"] },
  { client: "drive finance", months: ["2026-10", "2026-11"] },
];
// The sheet has a row per month, so a training over two months has two. They are one when they carry the same dates, when
// the calendar has their days in one batch, when Amr confirmed it, or when Finance noted it ("There was 2 days in
// September", in the old tabs without dates).
function sameTraining(a: FinanceStatusRow, b: FinanceStatusRow, batches: Batch[]) {
  if (client(a) !== client(b) || a.month === b.month) return false;
  if (a.start && a.end && a.start === b.start && a.end === b.end) return true;
  if (batches.some((x) => inBatch(a, x) && inBatch(b, x))) return true;
  if (CONFIRMED.some((c) => c.client === client(a) && c.months.includes(a.month) && c.months.includes(b.month))) return true;
  const [first, next] = a.month < b.month ? [a, b] : [b, a];
  const noted = next.note.match(/there (?:was|were) (\d+) days? in ([a-z]+)/i);
  return !!noted && Number(noted[1]) === first.days && low(noted[2]) === low(MONTHS[Number(first.month.slice(5, 7)) - 1]);
}
// What holds the money up comes first, so a training is fully collected only when every month of it is.
const BEHIND: PayStatus[] = ["no_so", "blank", "so_issued", "partial", "collected"];
const uniq = (list: string[]) => [...new Set(list.filter(Boolean))];

export function trainings(rows: FinanceStatusRow[], today: string, batches: Batch[] = []): Open[] {
  const groups: FinanceStatusRow[][] = [];
  for (const r of rows.filter((x) => x.month >= FOLLOW_FROM).sort((a, b) => a.month.localeCompare(b.month))) {
    const mine = groups.find((g) => g.every((x) => x.month !== r.month) && g.some((x) => sameTraining(x, r, batches)));
    if (mine) mine.push(r);
    else groups.push([r]);
  }
  return groups.map((parts) => {
    const last = parts[parts.length - 1];
    const due = dueOn(last);
    const starts = uniq(parts.map((p) => p.start ?? "")).sort();
    const ends = uniq(parts.map((p) => p.end ?? "")).sort();
    return {
      ...last,
      month: parts[0].month,
      rate: parts.every((p) => p.rate === last.rate) ? last.rate : 0,
      days: parts.reduce((n, p) => n + p.days, 0),
      total: sum(parts),
      status: BEHIND.find((s) => parts.some((p) => p.status === s))!,
      pendingBy: uniq(parts.filter((p) => p.status !== "collected").map((p) => p.pendingBy)).join(", ") || last.pendingBy,
      note: uniq(parts.map((p) => p.note)).join(" · "),
      growth: uniq(parts.map((p) => p.growth)).pop() ?? "",
      start: starts[0] ?? null,
      end: ends[ends.length - 1] ?? null,
      parts, due, late: Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000),
    };
  });
}
// Still to be collected, longest waiting first: finished, or running with a whole month of it already behind.
export const openPayments = (rows: FinanceStatusRow[], today: string, batches: Batch[] = []) =>
  trainings(rows, today, batches)
    .filter((r) => r.status !== "collected" && r.parts.some((p) => dueOn(p) < today))
    .sort((a, b) => b.late - a.late || b.total - a.total);
// Paid in full, latest first. One can be paid before it ends.
export const collectedPayments = (rows: FinanceStatusRow[], today: string, batches: Batch[] = []) =>
  trainings(rows, today, batches)
    .filter((r) => r.status === "collected")
    .sort((a, b) => a.late - b.late || b.total - a.total);
export const sum = (rows: Pick<FinanceStatusRow, "total">[]) => rows.reduce((n, r) => n + r.total, 0);
export const egp = (n: number) => `EGP ${Math.round(n).toLocaleString("en-US")}`;
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

// The sheet is sent every hour, so two days without it means its script stopped.
export const staleSheet = (syncedAt: string, now: number) => now - Date.parse(syncedAt) > 2 * 86_400_000;

// "November and December 2026", "December 2026 and January 2027"
export function monthsText(r: { parts: Pick<FinanceStatusRow, "month">[] }, only = r.parts) {
  const year = (m: string) => m.slice(0, 4);
  const names = only.map((p, i) => (only[i + 1] && year(only[i + 1].month) === year(p.month) ? monthName(p.month).split(" ")[0] : monthName(p.month)));
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
export const daysText = (r: Pick<Open, "days" | "rate">) => `${r.days} ${r.days === 1 ? "day" : "days"}${r.rate ? ` × ${egp(r.rate)}` : ""}`;
// Each month's own status, only when they differ
export const statusByMonth = (r: Open) => (new Set(r.parts.map((p) => p.status)).size > 1 ? r.parts.map((p) => `${monthName(p.month).split(" ")[0]}: ${STATUS_TEXT[p.status]}`) : []);

const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// Sundays: every training still to be collected. `fresh` = finished in the last 7 days.
export function collectionsEmail(open: Open[], opts: { site: string; readOn: string; stale: boolean }) {
  const n = open.length;
  const isNew = (r: Open) => r.late > 0 && r.late <= 7;
  const fresh = open.filter(isNew).length;
  const part = open.filter((r) => r.status === "partial");
  const th = (t: string) => `<th align="left" style="padding:8px 10px;background:#0B1E3A;color:#fff;font-size:11px;text-transform:uppercase;letter-spacing:1px">${t}</th>`;
  const td = (v: string, i: number) => `<td style="padding:8px 10px;font-size:13px;color:#1A2436;border-top:1px solid #E1E7F1;vertical-align:top${i % 2 ? ";background:#F6F9FF" : ""}">${v}</td>`;
  const rows = open.map((r, i) =>
    `<tr>${td(`<b>${esc(r.corporate)}</b><br><span style="color:#5E6B82">${esc(monthsText(r))}${r.growth ? ` · ${esc(r.growth)}` : ""}</span>`, i)}${td(`${r.late > 0 ? `${r.late} day${r.late === 1 ? "" : "s"}` : `Still running, ends ${esc(dateLabel(r.due))}`}${isNew(r) ? "<br><span style=\"color:#2563EB;font-weight:600\">New</span>" : ""}`, i)}${td(esc(egp(r.total)), i)}${td(`${esc(STATUS_TEXT[r.status])}<br><span style="color:#5E6B82">${esc(statusByMonth(r).join(", ") || NEXT_STEP[r.status as keyof typeof NEXT_STEP])}</span>`, i)}</tr>`,
  ).join("");
  return {
    subject: `Collections: ${n} training${n === 1 ? "" : "s"} not fully collected${fresh ? `, ${fresh} new this week` : ""}`,
    html: emailLayout({
      greeting: "Hello,",
      heading: `${n} training${n === 1 ? " is" : "s are"} not fully collected`,
      intro: `These trainings are worth ${esc(egp(sum(open)))} in total${part.length ? `, including ${part.length} already partially collected (${esc(egp(sum(part)))} at full value)` : ""}. The status comes from the finance sheet, read on ${esc(dateLabel(opts.readOn))}.${opts.stale ? " <b>The sheet hasn't been read for more than two days, so this may be out of date.</b>" : ""}`,
      extra: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E1E7F1;border-radius:10px;border-collapse:separate;overflow:hidden;margin-bottom:18px"><tr>${th("Training")}${th("Since it ended")}${th("Value")}${th("Status")}</tr>${rows}</table>`,
      button: { label: "Open Collections", url: `${opts.site}/collections` },
      footnote: "Sent every Sunday at 10 AM Cairo time. A training leaves this list once Finance marks it Fully Collected in the sheet.",
    }),
  };
}
