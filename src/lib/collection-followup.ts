// The "Follow up" email on Collections: who has to act on a finished training that isn't fully collected, and what to ask.
// SO not created goes to its Growth member, everything else to Finance. Pure rules, tested in tests/collection-followup.test.ts.
import { emailLayout, esc } from "./email";
import { daysText, egp, monthsText, STATUS_TEXT, statusByMonth, type FinanceStatusRow, type Open, type PayStatus } from "./finance-status";

export type OpenStatus = Exclude<PayStatus, "collected">;
export type Person = { name: string; email: string };
// settings.collections_followup overrides these
export const FOLLOWUP = {
  finance: { name: "Nafea", email: "finance@meska.ai" },
  finance_cc: ["nabilkhalifa@meska.ai"],
  // asked for the sales order when the sheet has no Growth member (every tab before December 2026)
  growth_default: "youssefalrefaey@meska.ai",
};
export type FollowUpSettings = typeof FOLLOWUP;
export const MAX_MESSAGE = 1500;

export const teamFor = (s: PayStatus): "finance" | "growth" => (s === "no_so" ? "growth" : "finance");

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
// The same training in the next reading of the sheet, whatever happened to its status: one key per month of it, the first is its id.
const partKey = (r: FinanceStatusRow) => [r.month, tidy(r.corporate).toLowerCase(), r.start ?? "", r.total].join("|");
export const rowKeys = (r: Pick<Open, "parts">) => r.parts.map(partKey);
export const rowKey = (r: Pick<Open, "parts">) => partKey(r.parts[0]);

// Finance's spelling of a Growth member -> their name in the system
const SHEET_NAMES: Record<string, string> = { "ali salamh": "aly salama", "nesma al dakrouri": "nesma al-dakroury", youssef: "youssef alrefaey", "nabil khalifa": "nabil khalefa" };
export function growthPerson(sheetName: string, people: Person[], fallback: string): Person | null {
  const n = tidy(sheetName).toLowerCase();
  const want = SHEET_NAMES[n] ?? n;
  if (want) return people.find((p) => tidy(p.name).toLowerCase() === want) ?? null; // an unknown name is chosen by hand, never guessed
  return people.find((p) => p.email.toLowerCase() === fallback.toLowerCase()) ?? null;
}

// Everyone copied once, never the person it is sent to.
export function ccFor(to: string, status: PayStatus, sender: string, s: FollowUpSettings) {
  const list = teamFor(status) === "growth" ? [s.finance.email, sender] : [...s.finance_cc, sender];
  return [...new Set(list.map((e) => e.toLowerCase()))].filter((e) => e !== to.toLowerCase());
}

const running = (r: Open) => r.late <= 0 || (!!r.end && r.end > r.due);
const finished = (r: Open) => (running(r) ? `Part of this training is finished (it ends on ${day(r.end ?? r.due)})` : "This training has finished");
// The months this status is about, when the training's other months have another one
const its = (r: Open, what: string) => (statusByMonth(r).length ? `the ${what} for its ${monthsText(r, r.parts.filter((p) => p.status === r.status))} days` : `its ${what}`);

export function defaultMessage(r: Open) {
  const done = finished(r);
  switch (r.status) {
    case "no_so":
      return `${done}, but ${its(r, "sales order")} hasn't been created yet, so Finance can't collect the payment.\n\nPlease create the sales order and reply to all once it's done.`;
    case "partial":
      return `${done} and only part of its payment has been collected.\n\nPlease collect the remaining amount, then update the status and the collected amount in the finance sheet.`;
    case "so_issued":
      return `${done} and ${its(r, "sales order")} is issued, but the payment hasn't been collected yet.\n\nPlease collect the payment from the client and reply with an update on where it stands and when it's expected. Once it's in, please update the finance sheet.`;
    default:
      return `${done}, but ${its(r, "SO Status")} is empty in the finance sheet.\n\nPlease check where the payment stands and fill in SO Status, Pending By and Collected Amount.`;
  }
}

const SUBJECT: Record<OpenStatus, string> = { no_so: "Action needed: SO not created", partial: "collect the remaining amount", so_issued: "payment update needed", blank: "SO status missing" };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function followUpEmail(r: Open, o: { name: string; message: string; sender: string }) {
  const corporate = tidy(r.corporate);
  const row = (k: string, v: string): [string, string][] => (v ? [[k, esc(v)]] : []);
  return {
    subject: `${r.status === "no_so" ? "" : running(r) ? "Payment follow-up: " : "Training finished: "}${SUBJECT[r.status as OpenStatus]} – ${corporate} | ${monthsText(r)}`,
    html: emailLayout({
      greeting: `Dear ${tidy(o.name).split(" ")[0]},`,
      heading: corporate,
      intro: esc(o.message.trim()).replace(/\r?\n/g, "<br>"),
      rows: [
        ...row(r.parts.length > 1 ? "Months" : "Month", monthsText(r)),
        ...row("Dates", r.start && r.end ? (r.start === r.end ? day(r.start) : `${day(r.start)} to ${day(r.end)}`) : ""),
        ...row("Days", daysText(r)),
        ...row("Total", egp(r.total)),
        ...row("SO status", statusByMonth(r).join(", ") || (r.status === "blank" ? "Empty" : STATUS_TEXT[r.status])),
        ...row("Pending by", r.pendingBy),
        ...row("Growth member", r.growth),
      ],
      footnote: `Sent for ${esc(o.sender)}. Reply to this email to reach them.`,
    }),
  };
}
