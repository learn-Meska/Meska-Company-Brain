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
export const LEAD_DAYS = 5;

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

// ---------- The client's logo on the navy certificate ----------

// The template's navy behind the logo (top right of src/assets/certificate-bg.jpg)
export const CERT_NAVY: [number, number, number] = [2, 16, 72];

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const luminance = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export function contrast(a: [number, number, number], b: [number, number, number]) {
  const [x, y] = [luminance(...a), luminance(...b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const diff = (d: Uint8Array | Buffer, i: number, c: [number, number, number]) => Math.max(Math.abs(d[i] - c[0]), Math.abs(d[i + 1] - c[1]), Math.abs(d[i + 2] - c[2]));

// A solid background: the four corners are opaque and the same colour (e.g. a JPG logo on white).
export function solidBackground(d: Uint8Array | Buffer, w: number, h: number): [number, number, number] | null {
  const at = (x: number, y: number) => (y * w + x) * 4;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  if (corners.some((i) => d[i + 3] < 250)) return null;
  const c: [number, number, number] = [0, 1, 2].map((k) => Math.round(corners.reduce((s, i) => s + d[i + k], 0) / 4)) as [number, number, number];
  return corners.every((i) => diff(d, i, c) <= 24) ? c : null;
}

const BG_NEAR = 16; // this close to the background colour: background
const BG_FAR = 48; // this far: logo (in between fades, for smooth edges)

// Whether the logo reads on the navy: at least half of its visible pixels (by opacity) need a 3:1 contrast.
// RGBA pixels. A logo with a solid background is judged on what sits on that background.
export function logoReadsOnNavy(d: Uint8Array | Buffer, w: number, h: number) {
  const bg = solidBackground(d, w, h);
  let total = 0;
  let good = 0;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a < 0.5 || (bg && diff(d, i, bg) <= BG_FAR)) continue;
    total += a;
    if (contrast([d[i], d[i + 1], d[i + 2]], CERT_NAVY) >= 3) good += a;
  }
  return total === 0 || good / total >= 0.5;
}

// The logo in white: its shape kept, a solid background removed. Returns false (and changes nothing) for a
// fully opaque picture with no solid background, which would only turn into a white box.
export function whitenLogo(d: Uint8Array | Buffer, w: number, h: number) {
  const bg = solidBackground(d, w, h);
  if (!bg) {
    let opaque = true;
    for (let i = 3; i < d.length && opaque; i += 4) opaque = d[i] >= 250;
    if (opaque) return false;
  }
  for (let i = 0; i < d.length; i += 4) {
    if (bg) {
      const t = Math.min(1, Math.max(0, (diff(d, i, bg) - BG_NEAR) / (BG_FAR - BG_NEAR)));
      d[i + 3] = Math.round(d[i + 3] * t);
    }
    d[i] = d[i + 1] = d[i + 2] = 255;
  }
  return true;
}

// ---------- The certificates dashboard: one row per training ----------

// The dashboard lists trainings whose last day is today or later, and not before this date.
export const CERT_DASHBOARD_FROM = "2026-12-06";

export type CertStage = "missing" | "late" | "ready" | "emailed" | "not_sent";
export const CERT_STAGES: CertStage[] = ["late", "missing", "ready", "emailed", "not_sent"];
export const CERT_STAGE_LABEL: Record<CertStage, string> = {
  late: "Late",
  missing: "Missing",
  ready: "Ready to send",
  emailed: "PDF emailed",
  not_sent: "Over, not sent",
};

// Where a training's certificates stand today. "late" = something is still missing after the ready-by date.
export function certStage(s: { today: string; lastDate: string; names: number; hasLogo: boolean; emailedAt: string | null }): CertStage {
  const complete = s.names > 0 && s.hasLogo;
  if (complete && s.emailedAt) return "emailed";
  if (s.today > s.lastDate) return "not_sent";
  if (complete) return "ready";
  return s.today > readyBy(s.lastDate) ? "late" : "missing";
}

// ---------- Names added after the certificates were emailed ----------

const nameKey = (n: string) => n.trim().toLowerCase();
const without = (names: string[], drop: string[]) => {
  const gone = new Set(drop.map(nameKey));
  return names.filter((n) => !gone.has(nameKey(n)));
};

// The names that can be printed on their own: those added since the latest email, or, when nothing was
// added since, those the latest email added to the one before it. Nothing before the first email.
export function newNames(current: string[], sent: string[] | null, prevSent: string[] | null): string[] {
  if (!sent) return [];
  const pending = without(current, sent);
  if (pending.length) return pending;
  return prevSent ? without(current, prevSent) : [];
}

// The names a new email adds to the previous one (nothing if there was no previous email).
export const addedSince = (current: string[], sent: string[] | null) => (sent ? without(current, sent) : []);
