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

// Reminders after the certificates were emailed: print them 3 days before the last day, and hand them to the
// trainer 2 days before (with "print" too if they still aren't printed). Null when nothing is due today.
export const PRINT_DAYS = 3;
export const DELIVER_DAYS = 2;
export function handoffReminder(s: { today: string; lastDate: string; emailed: boolean; printed: boolean; delivered: boolean }): "print" | "deliver" | null {
  if (!s.emailed || s.delivered) return null;
  const left = daysUntil(s.today, s.lastDate);
  if (left === PRINT_DAYS && !s.printed) return "print";
  if (left === DELIVER_DAYS) return "deliver";
  return null;
}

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

// Whether the logo reads on the navy: at least half of its visible pixels (by opacity) need a 4.5:1 contrast
// (a dark red or mid blue only just shows at 3:1, so those turn white).
const READS = 4.5;
// RGBA pixels. A logo with a solid background is judged on what sits on that background.
export function logoReadsOnNavy(d: Uint8Array | Buffer, w: number, h: number, findBackground = true) {
  const bg = findBackground ? solidBackground(d, w, h) : null;
  let total = 0;
  let good = 0;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a < 0.5 || (bg && diff(d, i, bg) <= BG_FAR)) continue;
    total += a;
    if (contrast([d[i], d[i + 1], d[i + 2]], CERT_NAVY) >= READS) good += a;
  }
  return total === 0 || good / total >= 0.5;
}

// The logo in white: its shape kept, a solid background removed. Returns false (and changes nothing) for a
// fully opaque picture with no solid background, which would only turn into a white box.
export function whitenLogo(d: Uint8Array | Buffer, w: number, h: number, findBackground = true) {
  const bg = findBackground ? solidBackground(d, w, h) : null;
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

// ---------- Cleaning a logo taken from anywhere (a screenshot, a website, a JPG) ----------

// The background the logo sits on, read from its edges: a colour covering most of the border (a white box),
// or filling two whole sides (black bars left and right). A cut-out logo only touches its edges here and
// there, so it never qualifies.
const sides = (w: number, h: number) => {
  const top: number[] = [], bottom: number[] = [], left: number[] = [], right: number[] = [];
  for (let x = 0; x < w; x++) {
    top.push(x * 4);
    bottom.push(((h - 1) * w + x) * 4);
  }
  for (let y = 0; y < h; y++) {
    left.push(y * w * 4);
    right.push((y * w + w - 1) * 4);
  }
  return [top, bottom, left, right];
};
const opaqueBorder = (d: Uint8Array | Buffer, w: number, h: number) => {
  const idx = sides(w, h).flat();
  return idx.filter((i) => d[i + 3] >= 128).length >= idx.length * 0.6;
};
export function borderColour(d: Uint8Array | Buffer, w: number, h: number): [number, number, number] | null {
  const all = sides(w, h);
  const idx = all.flat();
  const opaque = idx.filter((i) => d[i + 3] >= 128);
  if (!opaque.length) return null;
  const buckets = new Map<number, number[]>();
  for (const i of opaque) {
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i);
  }
  const top = [...buckets.values()].sort((a, b) => b.length - a.length)[0];
  const c = [0, 1, 2].map((k) => Math.round(top.reduce((s, i) => s + d[i + k], 0) / top.length)) as [number, number, number];
  const is = (i: number) => d[i + 3] >= 128 && diff(d, i, c) <= 24;
  const share = idx.filter(is).length / idx.length;
  const fullSides = all.filter((side) => side.filter(is).length >= side.length * 0.95).length;
  return share >= 0.6 || fullSides >= 2 ? c : null;
}

// Makes the background reachable from the edges transparent (soft at the logo's edges).
function clearFromEdges(d: Uint8Array | Buffer, w: number, h: number, bg: [number, number, number]) {
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const visit = (p: number) => {
    if (seen[p]) return;
    seen[p] = 1;
    if (d[p * 4 + 3] >= 128 && diff(d, p * 4, bg) <= BG_FAR) stack.push(p);
  };
  for (let x = 0; x < w; x++) {
    visit(x);
    visit((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit(y * w + w - 1);
  }
  while (stack.length) {
    const p = stack.pop()!;
    const i = p * 4;
    d[i + 3] = Math.round(d[i + 3] * Math.min(1, Math.max(0, (diff(d, i, bg) - BG_NEAR) / (BG_FAR - BG_NEAR))));
    const x = p % w;
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < w * (h - 1)) visit(p + w);
  }
}

// Cut to what's visible.
function cropToContent(d: Uint8Array, w: number, h: number): { data: Uint8Array; width: number; height: number } {
  let [x0, y0, x1, y1] = [w, h, -1, -1];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (d[(y * w + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return { data: d, width: w, height: h };
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) out.set(d.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x1 + 1) * 4), y * cw * 4);
  return { data: out, width: cw, height: ch };
}

// Thin lines left at the edges (where a box met a frame), set apart from the logo by an empty gap: cleared.
function clearSlivers(img: { data: Uint8Array; width: number; height: number }) {
  const { data: d, width: w, height: h } = img;
  const MAX = 6;
  for (let pass = 0; pass < 2; pass++) {
    const col = (x: number) => {
      for (let y = 0; y < h; y++) if (d[(y * w + x) * 4 + 3] > 24) return true;
      return false;
    };
    const row = (y: number) => {
      for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 24) return true;
      return false;
    };
    const clearCols = (from: number, to: number) => {
      for (let y = 0; y < h; y++) for (let x = from; x < to; x++) d[(y * w + x) * 4 + 3] = 0;
    };
    const clearRows = (from: number, to: number) => {
      d.fill(0, from * w * 4, to * w * 4);
    };
    for (let j = 1; j <= MAX && j < w / 4; j++) if (!col(j)) { clearCols(0, j); break; }
    for (let j = 1; j <= MAX && j < w / 4; j++) if (!col(w - 1 - j)) { clearCols(w - j, w); break; }
    for (let j = 1; j <= MAX && j < h / 4; j++) if (!row(j)) { clearRows(0, j); break; }
    for (let j = 1; j <= MAX && j < h / 4; j++) if (!row(h - 1 - j)) { clearRows(h - j, h); break; }
  }
}

function visibleShare(d: Uint8Array) {
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 24) n++;
  return n / (d.length / 4);
}

function shave(img: { data: Uint8Array; width: number; height: number }) {
  const { data, width: w, height: h } = img;
  const out = new Uint8Array((w - 2) * (h - 2) * 4);
  for (let y = 1; y < h - 1; y++) out.set(data.subarray((y * w + 1) * 4, (y * w + w - 1) * 4), (y - 1) * (w - 2) * 4);
  return { data: out, width: w - 2, height: h - 2 };
}

// The logo only: every background layer peeled off (black bars, then the white box...), the holes in the
// letters cleared too, cut to the logo, and turned white if it wouldn't read on the navy.
export function cleanLogo(src: Uint8Array | Buffer, w: number, h: number) {
  // A logo that already has a transparent background is only trimmed: it's a proper cut-out.
  let cutOut = false;
  for (let i = 3; i < src.length && !cutOut; i += 4) cutOut = src[i] < 128;
  let img = cropToContent(Uint8Array.from(src), w, h);
  let last: [number, number, number] | null = null;
  let shaved = 0;
  for (let layer = 0; layer < 6 && !cutOut; layer++) {
    const bg = borderColour(img.data, img.width, img.height);
    // Past the outer layer only white, black or grey is peeled, so a coloured logo filling its edges stays.
    if (bg && last && Math.max(...bg) - Math.min(...bg) > 40) break;
    if (!bg) {
      // a screenshot's blurred 1–3 px frame hides the background: shave it and look again
      if (shaved >= 3 || img.width < 40 || img.height < 40 || !opaqueBorder(img.data, img.width, img.height)) break;
      img = shave(img);
      shaved++;
      layer--;
      continue;
    }
    const before = Uint8Array.from(img.data);
    clearFromEdges(img.data, img.width, img.height, bg);
    if (visibleShare(img.data) < 0.01) {
      img.data = before; // that was the logo itself
      break;
    }
    last = bg;
    clearSlivers(img);
    img = cropToContent(img.data, img.width, img.height);
    shaved = 0;
  }
  if (last) {
    // the innermost background also shows inside letters (the hole of an "o")
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const t = Math.min(1, Math.max(0, (diff(d, i, last) - BG_NEAR) / (BG_FAR - BG_NEAR)));
      d[i + 3] = Math.round(d[i + 3] * t);
    }
    clearSlivers(img);
    img = cropToContent(img.data, img.width, img.height);
  }
  // the backgrounds are gone by now: judge (and whiten) what's left as it is
  const whitened = !logoReadsOnNavy(img.data, img.width, img.height, false) && whitenLogo(img.data, img.width, img.height, false);
  return { ...img, whitened, cleaned: !!last };
}

// The client's logo next to Meska's: about the same visual weight (area) as the Meska logo in the top left,
// within limits so a square logo isn't too tall and a long one isn't too wide. Sizes in PDF points.
export const LOGO_AREA = 8000;
export const LOGO_MAX_W = 210;
export const LOGO_MAX_H = 72;
export function logoSize(w: number, h: number) {
  const aspect = w / h;
  let width = Math.sqrt(LOGO_AREA * aspect);
  let height = width / aspect;
  if (height > LOGO_MAX_H) [height, width] = [LOGO_MAX_H, LOGO_MAX_H * aspect];
  if (width > LOGO_MAX_W) [width, height] = [LOGO_MAX_W, LOGO_MAX_W / aspect];
  return { width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10 };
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

// ---------- Asking the client for the attendee list and logo ----------

export const CLIENT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const h = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export type ClientRequest = {
  contactName: string;
  client: string;
  program: string;
  days: number;
  lastDay: string; // already formatted, e.g. "Thursday, 17 December"
  deadline: string | null; // formatted; null when there's no time left: "as soon as you can"
  askNames: boolean;
  askLogo: boolean;
};

export const MAX_SUBJECT = 200;
export const MAX_BODY = 6000;

// The email to the client's point of contact as editable text: thanks, why we need it, exactly what to send,
// and by when. **bold**, numbered lines (1. ...) and dashed lines (- ...) are kept when it's sent.
export function clientRequestDraft(r: ClientRequest) {
  const first = r.contactName.trim().split(/\s+/)[0] || "there";
  const wanted = [r.askNames && "the final list of attendees", r.askLogo && "your logo"].filter(Boolean).join(" and ");
  const subject = `${r.client}: ${r.askNames && r.askLogo ? "attendee list and logo" : r.askNames ? "attendee list" : "logo"} for your certificates of completion`;
  const items = [
    r.askNames && "**The final list of attendees**: each person's full name exactly as it should be printed on their certificate. An Excel sheet or a simple list in your reply is perfect.",
    r.askLogo && "**Your company logo, in two versions**: the **white logo** and the **regular (coloured) logo**, ideally as PNG with a transparent background, or as a vector file (SVG, PDF or AI).",
  ].filter(Boolean) as string[];
  const by = r.deadline ? `by **${r.deadline}**` : "as soon as you can";
  const body = [
    `Dear ${first},`,
    `Thank you for trusting Meska AI with your team's training. It has been a pleasure working with ${r.client} on **${r.program}**.`,
    `As the training wraps up on **${r.lastDay}**, we are preparing a certificate of completion for every attendee, recognising their ${r.days} day${r.days === 1 ? "" : "s"} of training. To issue them and make sure they are customised for ${r.client}, we need ${wanted}:`,
    items.map((t, i) => `${i + 1}. ${t}`).join("\n"),
    `Could you please reply to this email with ${items.length > 1 ? "them" : "it"} ${by}? That gives us time to prepare and print the certificates before the last session.`,
    "If you have any questions, just reply here and we'll be happy to help.",
    "Best regards,\n**The Meska AI Team**",
  ].join("\n\n");
  return { subject, body };
}

// **bold**, [text](https://…) and plain https:// links
const LINK = 'style="color:#2563EB;font-weight:600"';
const inline = (s: string) =>
  h(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/g, (_, text, url, bare) => `<a href="${url ?? bare}" ${LINK}>${text ?? bare}</a>`)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

// "| a | b |" lines: the first is the header. A colour behind it is set as an attribute too, since Gmail drops
// the CSS shorthand.
function tableHtml(lines: string[]) {
  const [head, ...rows] = lines.map((l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
  const th = head.map((c) => `<th align="left" bgcolor="#0B1E3A" style="padding:9px 12px;background-color:#0B1E3A;color:#ffffff;font-size:12px;font-weight:600">${inline(c)}</th>`).join("");
  const tr = rows.map((r) => `<tr>${r.map((c) => `<td style="padding:9px 12px;border-top:1px solid #E1E7F1;font-size:13.5px;color:#1A2436;vertical-align:top">${inline(c)}</td>`).join("")}</tr>`).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid #E1E7F1;border-radius:10px;border-collapse:separate;overflow:hidden"><tr>${th}</tr>${tr}</table>`;
}

// The text as HTML: blank lines split paragraphs; "1." and "-" lines become lists, "| a | b |" lines a table.
export function clientEmailBlocks(body: string) {
  return body
    .replace(/\r/g, "")
    .trim()
    .split(/\n\s*\n/)
    .map((b) => {
      const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length > 1 && lines.every((l) => /^\|.*\|$/.test(l))) return tableHtml(lines);
      if (lines.length && lines.every((l) => /^\d+[.)]\s/.test(l)))
        return `<ol style="margin:0 0 16px;padding-left:20px">${lines.map((l) => `<li style="margin:0 0 10px">${inline(l.replace(/^\d+[.)]\s+/, ""))}</li>`).join("")}</ol>`;
      if (lines.length && lines.every((l) => /^[-•]\s/.test(l)))
        return `<ul style="margin:0 0 16px;padding-left:20px">${lines.map((l) => `<li style="margin:0 0 10px">${inline(l.replace(/^[-•]\s+/, ""))}</li>`).join("")}</ul>`;
      return `<p style="margin:0 0 14px">${lines.map(inline).join("<br>")}</p>`;
    })
    .join("\n");
}

// The branded email around the text.
export function clientEmailHtml(body: string, heading = "Your team's certificates of completion") {
  const blocks = clientEmailBlocks(body);
  return `<!doctype html><html><body style="margin:0;background:#F5F7FC;font-family:Poppins,Segoe UI,Arial,sans-serif;color:#1F2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F7FC;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #E1E7F1">
<tr><td bgcolor="#0B1E3A" style="background-color:#0B1E3A;background-image:linear-gradient(150deg,#0B1E3A,#14315E 45%,#1D4ED8);padding:22px 28px;color:#ffffff">
<img src="cid:meska-logo" alt="Meska AI" width="140" style="display:block;height:auto;border:0;margin-bottom:12px">
<div style="font-size:19px;font-weight:700">${h(heading)}</div></td></tr>
<tr><td style="padding:26px 28px;font-size:14.5px;line-height:1.65;color:#33415C">
${blocks}
</td></tr>
<tr><td style="padding:16px 28px;background:#F5F7FC;font-size:11.5px;color:#97A3B8">© 2026 Meska AI</td></tr>
</table></td></tr></table></body></html>`;
}

export function clientRequestEmail(r: ClientRequest) {
  const { subject, body } = clientRequestDraft(r);
  return { subject, html: clientEmailHtml(body) };
}
