// Certificates of completion: the rules, without a database, so they can be tested.

// managers: the only logins that see and change certificates (by user id); recipients: who gets the emails.
export type CertificateSettings = { line1: string; line2: string; recipients: string[]; managers: string[] };
export const DEFAULT_CERTIFICATES: CertificateSettings = { line1: "For Completing {days} Days of Meska’s AI Training", line2: "{date}", recipients: [], managers: [] };
export const MAX_LINE = 200;
export const MAX_NAMES = 500;
export const MAX_NAME = 80;

// Ready this many days before the last training day; the check starts LEAD_DAYS before it, so whatever
// is missing is reported in time to fix it.
export const READY_DAYS = 3;
export const LEAD_DAYS = 6;

// Which training a day belongs to: its deal, else its batch, else the day itself.
export const trainingKey = (b: { id: string; deal_id: string | null; batch_id: string | null }) => b.deal_id ?? b.batch_id ?? b.id;

// 2026-12-06 → 06-12-2026, as on the template
export const certDate = (iso: string) => iso.split("-").reverse().join("-");

// {days} and {date} filled in; "1 Days" reads "1 Day".
export function fillLine(template: string, days: number, lastDate: string) {
  return template.replaceAll("{days}", String(days)).replaceAll("{date}", certDate(lastDate)).replace(/\b1 Days\b/g, "1 Day").replace(/\s+/g, " ").trim();
}

export function lineError(s: string) {
  if (s.length > MAX_LINE) return `Keep each line under ${MAX_LINE} characters.`;
  const unknown = s.match(/\{(?!days\}|date\})[^}]*\}/);
  return unknown ? `${unknown[0]} isn't a placeholder. Use {days} and {date}.` : null;
}

// Each part of a name starts with a capital: "amr khattab" and "AMR KHATTAB" both read "Amr Khattab",
// "el-sayed" reads "El-Sayed". A part already written in mixed case ("McDonald") keeps its own spelling.
export function capitalizeName(name: string) {
  return name.replace(/\p{L}[\p{L}\p{M}’']*/gu, (w) => {
    const letters = w.replace(/[’']/g, "");
    const mixed = letters !== letters.toLowerCase() && letters !== letters.toUpperCase();
    const rest = mixed ? w.slice(1) : w.slice(1).toLowerCase();
    return w[0].toUpperCase() + rest;
  });
}

// Names as typed or pasted (from Excel, only the first column; a leading "1." or "-" is dropped): trimmed,
// single spaces, each part capitalized, blanks and repeats dropped.
export function cleanNames(list: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const n = capitalizeName(raw.split("\t")[0].replace(/^[\s\d.)\-•*]+(?=\p{L})/u, "").replace(/\s+/g, " ").trim());
    if (n && !seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase());
      out.push(n);
    }
  }
  return out;
}

export function namesError(list: string[]) {
  if (!list.length) return "The list has no names.";
  if (list.length > MAX_NAMES) return `Up to ${MAX_NAMES} names per training.`;
  const long = list.find((n) => n.length > MAX_NAME);
  return long ? `"${long.slice(0, 30)}…" is longer than ${MAX_NAME} characters.` : null;
}

// Advance widths of DM Sans Bold per 1000 units of font size (measured from src/fonts).
const WIDTHS: Record<string, number> = {"0":704,"1":364,"2":577,"3":603,"4":650,"5":622,"6":634,"7":537,"8":633,"9":635," ":235,"!":309,"\"":367,"#":857,"$":604,"%":902,"&":781,"'":197,"(":405,")":405,"*":513,"+":579,",":246,"-":576,".":252,"/":427,":":254,";":278,"<":579,"=":579,">":579,"?":538,"@":1046,"A":709,"B":638,"C":738,"D":707,"E":583,"F":556,"G":778,"H":714,"I":272,"J":541,"K":653,"L":558,"M":886,"N":729,"O":784,"P":614,"Q":784,"R":631,"S":604,"T":597,"U":685,"V":706,"W":1018,"X":670,"Y":635,"Z":577,"[":377,"\\":427,"]":377,"^":677,"_":725,"`":235,"a":586,"b":655,"c":607,"d":655,"e":602,"f":371,"g":596,"h":618,"i":274,"j":274,"k":578,"l":267,"m":941,"n":617,"o":610,"p":655,"q":655,"r":409,"s":532,"t":433,"u":616,"v":565,"w":820,"x":571,"y":604,"z":490,"{":470,"|":272,"}":470,"~":579,"À":709,"Á":709,"Â":709,"Ã":709,"Ä":709,"Å":709,"Æ":945,"Ç":738,"È":583,"É":583,"Ê":583,"Ë":583,"Ì":272,"Í":272,"Î":272,"Ï":272,"Ñ":729,"Ò":784,"Ó":784,"Ô":784,"Õ":784,"Ö":784,"Ø":777,"Ù":685,"Ú":685,"Û":685,"Ü":685,"Ý":635,"à":586,"á":586,"â":586,"ã":586,"ä":586,"å":586,"æ":944,"ç":607,"è":602,"é":602,"ê":602,"ë":602,"ì":267,"í":267,"î":267,"ï":267,"ñ":617,"ò":610,"ó":610,"ô":610,"õ":610,"ö":610,"ø":594,"ù":616,"ú":616,"û":616,"ü":616,"ý":604,"ÿ":604,"’":255,"‘":255,"–":696,"—":918};
const AVERAGE = 600;

export const textWidth = (text: string, size: number) => ([...text].reduce((w, ch) => w + (WIDTHS[ch] ?? AVERAGE), 0) * size) / 1000;

// The name's font size: as large as the template's (MAX) while it fits the width, smaller for longer names.
export const NAME_MAX = 48;
export const NAME_MIN = 18;
export const NAME_WIDTH = 520;
export function nameSize(name: string, maxWidth = NAME_WIDTH) {
  const at1 = textWidth(name, 1);
  if (!at1) return NAME_MAX;
  return Math.max(NAME_MIN, Math.min(NAME_MAX, Math.floor((maxWidth / at1) * 10) / 10));
}
// Names too long for one line even at the smallest size wrap onto a second line.
export const nameFits = (name: string) => textWidth(name, nameSize(name)) <= NAME_WIDTH;

export type CertificateState = {
  live: boolean; // the training has days that aren't cancelled
  days: number;
  lastDate: string | null;
  names: number;
  hasLogo: boolean;
};

// What is still missing before the certificates can be made.
export function missingParts(s: CertificateState) {
  const out: string[] = [];
  if (!s.names) out.push("the attendee list");
  if (!s.hasLogo) out.push("the client's logo");
  return out;
}

// Days from today to the last training day (both YYYY-MM-DD).
export const daysUntil = (today: string, lastDate: string) => Math.round((Date.parse(lastDate) - Date.parse(today)) / 86_400_000);

// The daily check: from LEAD_DAYS before the last day until the last day itself.
export const inWindow = (today: string, lastDate: string | null) => !!lastDate && daysUntil(today, lastDate) >= 0 && daysUntil(today, lastDate) <= LEAD_DAYS;

// The date by which the certificates must be ready.
export const readyBy = (lastDate: string) => new Date(Date.parse(lastDate) - READY_DAYS * 86_400_000).toISOString().slice(0, 10);

// Names from a CSV or Excel export: the "name" column when there is one (the participants template has it),
// otherwise the first column, one name per row.
export function namesFromCsv(rows: string[][]) {
  const filled = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (!filled.length) return [];
  const header = filled[0].map((h) => h.replace(/^﻿/, "").trim().toLowerCase());
  const at = header.findIndex((h) => h === "name" || h === "full name" || h === "names");
  const col = at >= 0 ? at : 0;
  return cleanNames((at >= 0 ? filled.slice(1) : filled).map((r) => r[col] ?? ""));
}
