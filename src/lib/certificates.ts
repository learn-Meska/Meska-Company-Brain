import "server-only";
import { createHash } from "crypto";
import sharp from "sharp";
import { renderCertificates } from "./certificate-pdf";
import { tickedCertificates } from "./team-access";
import {
  DEFAULT_CERTIFICATES,
  LEAD_DAYS,
  CERT_DASHBOARD_FROM,
  addedSince,
  certStage,
  newNames,
  cleanNames,
  daysUntil,
  handoffReminder,
  PRINT_DAYS,
  fillLine,
  inWindow,
  cleanLogo,
  clientRequestDraft,
  missingParts,
  readyBy,
  trainingKey,
  type CertStage,
  type CertificateSettings,
} from "./certificate";
import { esc } from "./email";
import { fmtDate, todayISO } from "./format";
import { notify, userById } from "./notify";
import { getSetting } from "./scoring";
import { getCurrentUser } from "./auth";
import { notFound } from "next/navigation";
import { db, fetchAll } from "./supabase";

export const BUCKET = "certificates";
const DEAD = ["cancelled", "rejected"];

type Day = {
  id: string;
  deal_id: string | null;
  batch_id: string | null;
  program_name: string;
  date: string;
  day_number: number;
  status: string;
  contact_name: string | null;
  contact_email: string | null;
};
type Row = {
  training_key: string;
  logo_path: string | null;
  logo_name: string | null;
  names: string[] | null;
  line1: string | null;
  line2: string | null;
  ready_sent_at: string | null;
  ready_signature: string | null;
  missing_sent_on: string | null;
  sent_names: string[] | null;
  prev_sent_names: string[] | null;
  client_request_sent_at: string | null;
  client_request_to: string | null;
  printed_at: string | null;
  delivered_at: string | null;
  handoff_reminded_on: string | null;
};
const ROW = "training_key, logo_path, logo_name, names, line1, line2, ready_sent_at, ready_signature, missing_sent_on, sent_names, prev_sent_names, client_request_sent_at, client_request_to, printed_at, delivered_at, handoff_reminded_on";
const DAY = "id, deal_id, batch_id, program_name, date, day_number, status, contact_name, contact_email";

export async function certificateSettings(): Promise<CertificateSettings> {
  return { ...DEFAULT_CERTIFICATES, ...(await getSetting<Partial<CertificateSettings>>("certificates", {})) };
}

// Certificates are managed by the logins listed in settings.certificates.managers, and by Training Excellence
// members with the "Manage certificates" tick (tickedCertificates, never implied for admins).
export async function managesCertificates(u: { id: string; permissions?: string[] | null } | null) {
  return !!u && (tickedCertificates(u) || (await certificateSettings()).managers.includes(u.id));
}

export async function requireCertificateManager() {
  const u = await getCurrentUser();
  if (!u || !(await managesCertificates(u))) notFound();
  return u;
}

export type TrainingCertificates = {
  key: string;
  dealId: string | null;
  program: string;
  bookingId: string; // first live day, for links
  days: number;
  lastDate: string | null;
  names: string[];
  namesFromDeal: boolean; // the names shown come from the deal's participant list
  hasOwnNames: boolean; // names were pasted on the Certificates box
  newNames: string[]; // added after the certificates were emailed, printable on their own
  logo: { path: string; name: string } | null;
  ownLine1: string | null;
  ownLine2: string | null;
  line1: string; // filled in
  line2: string;
  row: Row | null;
  settings: CertificateSettings;
};

// Everything the certificates of one training need, from any of its days.
export async function trainingCertificates(day: Pick<Day, "id" | "deal_id" | "batch_id">): Promise<TrainingCertificates | null> {
  const key = trainingKey(day);
  const q = db().from("bookings").select(DAY);
  const { data } = await (day.deal_id ? q.eq("deal_id", day.deal_id) : day.batch_id ? q.eq("batch_id", day.batch_id) : q.eq("id", day.id)).order("date");
  const all = (data ?? []) as Day[];
  if (!all.length) return null;
  const live = all.filter((d) => !DEAD.includes(d.status));
  const [{ data: row }, settings, { data: participants }] = await Promise.all([
    db().from("training_certificates").select(ROW).eq("training_key", key).maybeSingle(),
    certificateSettings(),
    day.deal_id ? db().from("deal_participants").select("name").eq("deal_id", day.deal_id).order("position").range(0, 999) : Promise.resolve({ data: null }),
  ]);
  const r = row as Row | null;
  // Names pasted on the Certificates box win; otherwise a deal's participant list.
  const own = cleanNames(r?.names ?? []);
  const namesFromDeal = !own.length && !!day.deal_id;
  const names = own.length ? own : cleanNames(((participants ?? []) as { name: string }[]).map((p) => p.name));
  const lastDate = live.length ? live[live.length - 1].date : null;
  const days = new Set(live.map((d) => d.date)).size;
  return {
    key,
    dealId: day.deal_id,
    program: (live[0] ?? all[0]).program_name,
    bookingId: (live[0] ?? all[0]).id,
    days,
    lastDate,
    names,
    namesFromDeal,
    hasOwnNames: own.length > 0,
    newNames: newNames(names, r?.sent_names ?? null, r?.prev_sent_names ?? null),
    logo: r?.logo_path ? { path: r.logo_path, name: r.logo_name ?? "logo" } : null,
    ownLine1: r?.line1 ?? null,
    ownLine2: r?.line2 ?? null,
    line1: fillLine(r?.line1 || settings.line1, days, lastDate ?? todayISO()),
    line2: fillLine(r?.line2 || settings.line2, days, lastDate ?? todayISO()),
    row: r,
    settings,
  };
}

// The logo as it goes on the certificates: its backgrounds removed and cut to the logo, kept in its colours
// when it reads on the navy, otherwise in white.
export async function prepareLogo(original: Buffer) {
  const { data, info } = await sharp(original).rotate().resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const logo = cleanLogo(data, info.width, info.height);
  const png = await sharp(logo.data, { raw: { width: logo.width, height: logo.height, channels: 4 } }).png().toBuffer();
  return { data: png, format: "png" as const, width: logo.width, height: logo.height, whitened: logo.whitened, cleaned: logo.cleaned };
}

export async function logoImage(path: string) {
  const { data } = await db().storage.from(BUCKET).download(path);
  if (!data) return null;
  return prepareLogo(Buffer.from(await data.arrayBuffer()));
}

export async function certificatesPdf(t: TrainingCertificates, names = t.names) {
  const logo = t.logo ? await logoImage(t.logo.path) : null;
  return renderCertificates({ names, line1: t.line1, line2: t.line2, logo: logo && { data: logo.data, format: logo.format, width: logo.width, height: logo.height } });
}

export const pdfName = (t: Pick<TrainingCertificates, "program">, onlyNew = false) =>
  `Certificates - ${t.program.replace(/[^\w\- ]+/g, "_").trim() || "training"}${onlyNew ? " - new names" : ""}.pdf`;

const signature = (t: TrainingCertificates) => createHash("sha256").update(JSON.stringify([t.names, t.logo?.path, t.line1, t.line2])).digest("hex");

async function recipients(t: TrainingCertificates) {
  return Promise.all(t.settings.recipients.map((id) => userById(id)));
}

const isQa = (program: string) => /^qa\b/i.test(program.trim());

// Emails the certificates once everything is in, within LEAD_DAYS of the last day; again if anything on them
// changed since. Outside the window (or once the training is over) nothing is sent.
export async function sendIfReady(t: TrainingCertificates, today = todayISO()) {
  if (!t.lastDate || !inWindow(today, t.lastDate) || isQa(t.program) || missingParts({ live: true, days: t.days, lastDate: t.lastDate, names: t.names.length, hasLogo: !!t.logo }).length) return false;
  const sig = signature(t);
  if (t.row?.ready_signature === sig) return false;
  const update = !!t.row?.ready_sent_at;
  // Claim it first so an overlapping run can't send it twice.
  const { data: claimed } = await db()
    .from("training_certificates")
    .update({ ready_signature: sig, ready_sent_at: new Date().toISOString(), sent_names: t.names, prev_sent_names: t.row?.sent_names ?? null })
    .eq("training_key", t.key)
    .filter("ready_signature", t.row?.ready_signature ? "eq" : "is", t.row?.ready_signature ?? null)
    .select("training_key");
  if (!claimed?.length) return false;
  const pdf = await certificatesPdf(t);
  const n = t.names.length;
  // Names added since the last email also come as their own file, to print just those.
  const added = update ? addedSince(t.names, t.row?.sent_names ?? null) : [];
  const addedPdf = added.length ? await certificatesPdf(t, added) : null;
  await notify(await recipients(t), {
    title: `Certificates ${update ? "updated" : "ready"}: ${t.program}`,
    body: `${n} certificate${n === 1 ? "" : "s"}, last day ${fmtDate(t.lastDate, { day: "numeric", month: "short" })}.`,
    link: `/dashboard/${t.bookingId}`,
    email: {
      subject: `Certificates ${update ? "updated" : "ready"}: ${t.program} — ${n} attendee${n === 1 ? "" : "s"}, last day ${fmtDate(t.lastDate, { weekday: "short", day: "numeric", month: "short" })}`,
      heading: update ? "The certificates were updated" : "The certificates are ready",
      intro: added.length
        ? `${added.length} name${added.length === 1 ? " was" : "s were"} added since the certificates were sent. Two files are attached: all ${n} certificates, and the ${added.length} new one${added.length === 1 ? "" : "s"} only, so you can print just those.`
        : `${update ? "Something on the certificates changed since they were sent, so here is the new file" : "The certificates of completion are attached"}, one page per attendee, ready to print and hand to the trainer.`,
      rows: [
        ["Training", esc(t.program)],
        ["Attendees", String(n)],
        ...(added.length ? ([["New names", added.map(esc).join("<br>")]] as [string, string][]) : []),
        ["Wording", `${esc(t.line1)}<br>${esc(t.line2)}`],
        ["Last day", esc(fmtDate(t.lastDate, { weekday: "long", day: "numeric", month: "long" }))],
      ],
      next: ["Check the names, then print the file and give it to the trainer before the last day."],
      button: "Open the training",
      attachments: [
        { filename: pdfName(t), content: pdf, contentType: "application/pdf" },
        ...(addedPdf ? [{ filename: pdfName(t, true), content: addedPdf, contentType: "application/pdf" }] : []),
      ],
    },
  });
  return true;
}

// At most one "not ready" email a day per training, from LEAD_DAYS before the last day.
async function sendMissing(t: TrainingCertificates, today: string) {
  if (!t.lastDate || isQa(t.program) || t.row?.missing_sent_on === today) return false;
  const missing = missingParts({ live: true, days: t.days, lastDate: t.lastDate, names: t.names.length, hasLogo: !!t.logo });
  if (!missing.length) return false;
  const { data: claimed } = await db()
    .from("training_certificates")
    .update({ missing_sent_on: today })
    .eq("training_key", t.key)
    .filter("missing_sent_on", t.row?.missing_sent_on ? "eq" : "is", t.row?.missing_sent_on ?? null)
    .select("training_key");
  if (!claimed?.length) return false;
  const due = readyBy(t.lastDate);
  const late = today > due;
  const what = missing.join(" and ");
  await notify(await recipients(t), {
    title: `Certificates not ready: ${t.program}`,
    body: `Missing ${what}.`,
    link: `/dashboard/${t.bookingId}`,
    email: {
      subject: `Action needed: certificates for ${t.program} aren't ready — missing ${what}`,
      heading: "The certificates can't be made yet",
      intro: `The certificates for this training need ${late ? "to be ready now" : `to be ready by <b>${esc(fmtDate(due, { weekday: "long", day: "numeric", month: "long" }))}</b>`}, but ${esc(what)} ${missing.length === 1 ? "is" : "are"} missing.`,
      rows: [
        ["Training", esc(t.program)],
        ["Last day", esc(fmtDate(t.lastDate, { weekday: "long", day: "numeric", month: "long" }))],
        ["Missing", esc(what)],
        ["Attendees so far", String(t.names.length)],
      ],
      next: [
        `Open the training and add ${esc(what)} in the Certificates box. You can paste the names straight into the box, one per line.`,
        "The certificates are emailed to you as soon as nothing is missing.",
      ],
      button: "Add what's missing",
    },
  });
  return true;
}

// "Print them" 3 days before the last day, "hand them to the trainer" 2 days before, until the boxes on the
// certificates dashboard are ticked. Once a day at most.
async function sendHandoff(t: TrainingCertificates, today: string) {
  if (!t.lastDate || !t.row) return false;
  const printed = !!t.row.printed_at;
  const due = handoffReminder({ today, lastDate: t.lastDate, emailed: !!t.row.ready_sent_at, printed, delivered: !!t.row.delivered_at });
  if (!due || t.row.handoff_reminded_on === today) return false;
  const { data: claimed } = await db()
    .from("training_certificates")
    .update({ handoff_reminded_on: today })
    .eq("training_key", t.key)
    .filter("handoff_reminded_on", t.row.handoff_reminded_on ? "eq" : "is", t.row.handoff_reminded_on ?? null)
    .select("training_key");
  if (!claimed?.length) return false;
  const n = t.names.length;
  const lastDay = esc(fmtDate(t.lastDate, { weekday: "long", day: "numeric", month: "long" }));
  const print = due === "print";
  const todo = print ? "printed" : printed ? "handed to the trainer" : "printed and handed to the trainer";
  await notify(await recipients(t), {
    title: `Certificates to ${print ? "print" : "hand to the trainer"}: ${t.program}`,
    body: `${n} certificate${n === 1 ? "" : "s"}, last day ${fmtDate(t.lastDate, { day: "numeric", month: "short" })}.`,
    link: "/admin/certificates",
    email: {
      subject: `Reminder: certificates for ${t.program} need to be ${todo}`,
      heading: print ? "Time to print the certificates" : "Time to hand the certificates to the trainer",
      intro: print
        ? `The last day of this training is in ${PRINT_DAYS} days. Please print the certificates, so they can go to the trainer tomorrow.`
        : `The last day of this training is in 2 days. The certificates need to be ${todo} today, so the trainer can give them to the attendees.`,
      rows: [
        ["Training", esc(t.program)],
        ["Certificates", String(n)],
        ["Last day", lastDay],
        ["Printed", printed ? "Yes" : "Not yet"],
      ],
      next: [`When it's done, tick <b>${print ? "Printed" : "Delivered to trainer"}</b> on the certificates dashboard.`],
      button: "Open the certificates dashboard",
    },
  });
  return true;
}

// Daily: every training whose last day is within LEAD_DAYS.
export async function runCertificates(today = todayISO()) {
  const out = { ready: 0, missing: 0, handoff: 0 };
  const until = new Date(Date.parse(today) + LEAD_DAYS * 86_400_000).toISOString().slice(0, 10);
  const { data } = await db().from("bookings").select(DAY).gte("date", today).lte("date", until).not("status", "in", `(${DEAD.join(",")})`).range(0, 1999);
  const seen = new Set<string>();
  for (const d of (data ?? []) as Day[]) {
    const key = trainingKey(d);
    if (seen.has(key)) continue;
    seen.add(key);
    const t = await trainingCertificates(d);
    if (!t?.lastDate || !inWindow(today, t.lastDate) || isQa(t.program)) continue;
    // a row to claim against
    if (!t.row) {
      await db().from("training_certificates").upsert({ training_key: t.key }, { onConflict: "training_key", ignoreDuplicates: true });
      t.row = { training_key: t.key, logo_path: null, logo_name: null, names: null, line1: null, line2: null, ready_sent_at: null, ready_signature: null, missing_sent_on: null, sent_names: null, prev_sent_names: null, client_request_sent_at: null, client_request_to: null, printed_at: null, delivered_at: null, handoff_reminded_on: null };
    }
    if (await sendIfReady(t, today)) out.ready++;
    else if (daysUntil(today, t.lastDate) <= LEAD_DAYS && (await sendMissing(t, today))) out.missing++;
    if (await sendHandoff(t, today)) out.handoff++;
  }
  return out;
}


// ---------- Dashboard ----------

export type CertificateRow = {
  key: string;
  bookingId: string;
  client: string;
  program: string;
  days: number;
  lastDate: string;
  readyBy: string;
  remindFrom: string; // reminders start, and the day to ask the client by
  hasLogo: boolean;
  names: number;
  namesFrom: "pasted" | "deal" | "none";
  newNames: number;
  stage: CertStage;
  emailedAt: string | null;
  lastReminder: string | null;
  // the client's point of contact (from the training's days) and when they were last asked for the list/logo
  contactName: string;
  contactEmail: string;
  requestedAt: string | null;
  requestedTo: string | null;
  // ticked by hand: printed, and handed to the trainer for the client
  printedAt: string | null;
  deliveredAt: string | null;
};

// Every training that hasn't ended (last day today or later, and from CERT_DASHBOARD_FROM), one row each,
// nearest last day first.
export async function certificatesOverview(today = todayISO()): Promise<CertificateRow[]> {
  const since = today > CERT_DASHBOARD_FROM ? today : CERT_DASHBOARD_FROM;
  // early enough to catch the first day of a long training
  const from = new Date(Date.parse(today) - 150 * 86_400_000).toISOString().slice(0, 10);
  const { data } = await fetchAll<Day>((a, b) => db().from("bookings").select(DAY).gte("date", from).not("status", "in", `(${DEAD.join(",")})`).order("id").range(a, b));
  const groups = new Map<string, Day[]>();
  for (const d of data) {
    if (/^qa\b/i.test(d.program_name.trim())) continue;
    const k = trainingKey(d);
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  const live = [...groups.entries()]
    .map(([key, days]) => ({ key, days: days.sort((x, y) => x.date.localeCompare(y.date)) }))
    .filter((g) => g.days[g.days.length - 1].date >= since);
  const keys = live.map((g) => g.key);
  const dealIds = [...new Set(live.map((g) => g.days[0].deal_id).filter((x): x is string => !!x))];
  const [rows, deals, people] = await Promise.all([
    keys.length ? fetchAll<Row>((a, b) => db().from("training_certificates").select(ROW).in("training_key", keys).order("training_key").range(a, b)) : Promise.resolve({ data: [] as Row[] }),
    dealIds.length ? db().from("deals").select("id, company_name").in("id", dealIds) : Promise.resolve({ data: [] }),
    dealIds.length ? fetchAll<{ deal_id: string; name: string }>((a, b) => db().from("deal_participants").select("deal_id, name").in("deal_id", dealIds).order("position").order("id").range(a, b)) : Promise.resolve({ data: [] as { deal_id: string; name: string }[] }),
  ]);
  const rowOf = new Map(rows.data.map((r) => [r.training_key, r]));
  const company = new Map(((deals.data ?? []) as { id: string; company_name: string | null }[]).map((d) => [d.id, d.company_name]));
  const dealNames = new Map<string, string[]>();
  for (const p of people.data) dealNames.set(p.deal_id, [...(dealNames.get(p.deal_id) ?? []), p.name]);

  return live
    .map(({ key, days }) => {
      const first = days[0];
      const last = days[days.length - 1];
      const r = rowOf.get(key) ?? null;
      const own = cleanNames(r?.names ?? []);
      const fromDeal = first.deal_id ? cleanNames(dealNames.get(first.deal_id) ?? []) : [];
      const list = own.length ? own : fromDeal;
      const names = list.length;
      const hasLogo = !!r?.logo_path;
      return {
        key,
        bookingId: first.id,
        client: (first.deal_id && company.get(first.deal_id)) || first.program_name,
        program: first.program_name,
        days: new Set(days.map((d) => d.date)).size,
        lastDate: last.date,
        readyBy: readyBy(last.date),
        remindFrom: new Date(Date.parse(last.date) - LEAD_DAYS * 86_400_000).toISOString().slice(0, 10),
        hasLogo,
        names,
        namesFrom: own.length ? ("pasted" as const) : fromDeal.length ? ("deal" as const) : ("none" as const),
        newNames: newNames(list, r?.sent_names ?? null, r?.prev_sent_names ?? null).length,
        stage: certStage({ today, lastDate: last.date, names, hasLogo, emailedAt: r?.ready_sent_at ?? null }),
        emailedAt: r?.ready_sent_at ?? null,
        lastReminder: r?.missing_sent_on ?? null,
        contactName: days.find((d) => d.contact_name)?.contact_name ?? "",
        contactEmail: days.find((d) => d.contact_email)?.contact_email ?? "",
        requestedAt: r?.client_request_sent_at ?? null,
        requestedTo: r?.client_request_to ?? null,
        printedAt: r?.printed_at ?? null,
        deliveredAt: r?.delivered_at ?? null,
      };
    })
    .sort((a, b) => a.lastDate.localeCompare(b.lastDate));
}

// ---------- Asking the client ----------

// The email asking the client's point of contact for what's missing, as editable text.
export async function clientRequestFor(t: TrainingCertificates, contactName: string, ask: { names: boolean; logo: boolean }, today = todayISO()) {
  const { data } = t.dealId ? await db().from("deals").select("company_name").eq("id", t.dealId).maybeSingle() : { data: null };
  const client = (data as { company_name: string | null } | null)?.company_name || t.program;
  // a day before the certificates must be ready, so there's time to print them
  const due = new Date(Date.parse(readyBy(t.lastDate!)) - 86_400_000).toISOString().slice(0, 10);
  return clientRequestDraft({
    contactName,
    client,
    program: t.program,
    days: t.days,
    lastDay: fmtDate(t.lastDate!, { weekday: "long", day: "numeric", month: "long" }),
    deadline: due >= today ? fmtDate(due, { weekday: "long", day: "numeric", month: "long" }) : null,
    askNames: ask.names,
    askLogo: ask.logo,
  });
}
