"use server";

import { alertIfReady } from "@/lib/client-emails";
import { sendShootingAlerts } from "@/lib/shooting-alerts";
import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { can, requireAccess, requireRole, requireTrainer, requireUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { esc, siteUrl } from "@/lib/email";
import { trainingIcs } from "@/lib/ics";
import { cairoStart, fmtDate, fmtTime, friendlyError, isUuid, nowTimeCairo, slotsFor, STATUS_LABEL, todayISO, trainerTitle } from "@/lib/format";
import { isSupportRole, MAX_SHADOWERS, SUPPORT, SUPPORT_ROLES, supportCols, type SupportRole } from "@/lib/phase";
import { supportError, supportIsPast, supportLines, supportNames, supportOf, tellSupport } from "@/lib/support";
import { saidFits, type SaidRow } from "@/lib/all-trainings";
import { assignableTrainers, trainerStatusesFor } from "@/lib/availability";
import { searchTrainers } from "@/lib/search";
import { getSetting } from "@/lib/scoring";
import { checkAudioFile, checkFile, isAudioPath, safeName, teamAddsAudio } from "@/lib/files";
import { audit, BOOKING_SELECT, bookingRows, notify, stepFor, trainerRecipient, userById, usersWithRoles, type BookingRow } from "@/lib/notify";
import { trainingTeam } from "@/lib/team";
import { canReopen, isReopened, deliveryOpen, ENGAGEMENT_LABEL, readDeliveryReport, readReopenReason, type DeliveryInput } from "@/lib/delivery";
import { FEEDBACK_SOURCE_LABEL, FEEDBACK_TEAM_LABEL, mayDeleteFeedback, RATING_LABEL, readTeamFeedback, seesTeamFeedback } from "@/lib/team-feedback";
import { editsGrowthTraining, seesDealOf } from "@/lib/team-people";
import { b2bBackupNews, tellBackup } from "@/lib/backup";
import { settleChangeRequests } from "@/lib/change-requests";
import { deliveryAnyTime } from "@/lib/feedback-mode";
import {
  renumberByDate,
  contactError,
  contactFields,
  DATE,
  dayError,
  dealTotal,
  fmtAmount,
  PAST_DATE,
  participantRows,
  proposalFileError,
  requestError,
  TIME,
  type NewRequest,
} from "@/lib/deal";

async function loadBookings(ids: string[]) {
  const valid = ids.filter(isUuid);
  if (!valid.length) return [];
  const { data } = await db().from("bookings").select(BOOKING_SELECT).in("id", valid);
  return (data ?? []) as BookingRow[];
}

const ACTIVE = ["needs_trainer", "pending_approval", "awaiting_trainer", "confirmed"];


function refresh() {
  for (const p of ["/bookings", "/calendar", "/dashboard", "/me", "/me/bookings", "/me/availability"]) revalidatePath(p);
}

const title = (b: BookingRow) => `${b.program_name} — Day ${b.day_number}`;
const when = (b: BookingRow) => `${fmtDate(b.date, { weekday: "short", day: "numeric", month: "short" })}, ${fmtTime(b.start_time)}–${fmtTime(b.end_time)}`;

/* ---------- Search ---------- */

export type DayQuery = { date: string; start: string; end: string; skillIds: string[] };

// Growth: check availability for several days at once, each with its own content (skills).
// With sameTrainer, only trainers free and matching on every day are returned.
export async function findForDays(input: { audienceId: string; industryId: string; sameTrainer: boolean; days: DayQuery[] }) {
  await requireAccess("te.find", "te.assign");
  if (!input.days.length) return { error: "Add at least one day." };
  for (const [i, d] of input.days.entries()) {
    if (!DATE.test(d.date)) return { error: `Pick a date for Day ${i + 1}.` };
    if (!TIME.test(d.start) || !TIME.test(d.end) || d.end <= d.start) return { error: `Check the time for Day ${i + 1}.` };
    if (!slotsFor(d.start, d.end).length) return { error: `Day ${i + 1}: the time must fall within Morning (9 AM – 5 PM) or Evening (6 PM – 11 PM).` };
  }
  const perDay = await Promise.all(
    input.days.map((d) => searchTrainers({ date: d.date, start: d.start, end: d.end, audienceId: input.audienceId, functionId: "", industryId: input.industryId, skillIds: d.skillIds })),
  );
  const slim = (t: Awaited<ReturnType<typeof searchTrainers>>["matches"][number]) => ({
    id: t.id,
    full_name: t.full_name,
    title: t.title,
    total: t.total,
    tier: t.tier ? { name: t.tier.name, color: t.tier.color } : null,
    feedback: t.feedback.average,
    delivered: t.delivered,
    skills: t.skills.map((s) => s.name),
  });
  const days = perDay.map((r) => r.matches.map(slim));
  const common = input.sameTrainer ? days[0].filter((t) => days.every((list) => list.some((x) => x.id === t.id))) : [];
  return { days, common };
}

/* ---------- New deal: request a training (trainer optional for the booking team) ---------- */

// Every active trainer not already booked at that day and time, whether or not they marked it as available
// (available: they did). No industry, audience level, function or skill filter.
async function openTrainers(d: { date: string; start: string; end: string }) {
  const r = await searchTrainers({ date: d.date, start: d.start, end: d.end, audienceId: "", functionId: "", industryId: "", skillIds: [], anyAvailability: true });
  return r.matches.map((t) => ({ id: t.id, full_name: t.full_name, title: t.title, available: r.freeIds?.includes(t.id) ?? true }));
}

// Request page, booking team only: the trainers who can be booked on each day. Growth never gets names here; its form asks
// checkAvailability (src/app/(app)/availability/actions.ts), which answers yes or no.
export async function requestTrainerOptions(input: { days: { day_number: number; date: string; start: string; end: string }[] }) {
  await requireAccess("te.assign");
  if (!Array.isArray(input?.days)) return { error: "Add at least one training day." };
  for (const d of input.days) {
    const e = dayError(d);
    if (e) return { error: e };
  }
  return { days: await Promise.all(input.days.map((d) => openTrainers(d))) };
}

// Step 3: a one-time URL to upload the proposal straight to storage, under the uploader's own folder.
export async function createProposalUpload(fileName: string, size: number) {
  const me = await requireAccess("growth.new_deal", "te.assign");
  const bad = proposalFileError(fileName, size);
  if (bad) return { error: bad };
  const path = `${me.id}/${randomUUID()}-${safeName(fileName)}`;
  const { data, error } = await db().storage.from("proposals").createSignedUploadUrl(path);
  if (error) return { error: error.message };
  return { path, token: data.token };
}

export async function createRequest(input: NewRequest) {
  const me = await requireAccess("growth.new_deal", "te.assign");
  const invalid = requestError(input, { canAssign: can(me, "te.assign"), userId: me.id, today: todayISO(), nowTime: nowTimeCairo() });
  if (invalid) return { error: invalid };
  const participants = input.participants ?? [];
  // Only the booking team picks a trainer here (Growth's days all go to Training Excellence). A picked trainer
  // must still not be booked when the request is sent, and the proposal must really be in storage (the browser
  // uploads it first). All days are checked at once.
  const picked = input.days.filter((d) => d.trainer_id);
  const [free, { error: missingFile }] = await Promise.all([
    Promise.all(picked.map((d) => openTrainers(d))),
    db().storage.from("proposals").createSignedUrl(input.proposal.path, 60),
  ]);
  const gone = picked.find((d, i) => !free[i].some((t) => t.id === d.trainer_id));
  if (gone) return { error: `Day ${gone.day_number}: that trainer is already booked at that time. Pick another or leave it to Training Excellence.` };
  if (missingFile) return { error: "The training outline didn't finish uploading. Upload it again." };

  const programName = input.program_name.trim();
  const valuePerDay = Number(input.value_per_day);
  const dealDays = Number(input.deal_days);
  // deals.segment defaults to 'b2b': every deal Growth sends from New deal is a B2B deal.
  const { data: deal, error: dealErr } = await db()
    .from("deals")
    .insert({
      company_name: input.company_name.trim(),
      value_per_day: valuePerDay,
      days: dealDays,
      proposal_path: input.proposal.path,
      proposal_name: String(input.proposal.name).slice(0, 200),
      ...(input.client_needs?.trim() ? { client_needs: input.client_needs.trim() } : {}),
      proposal_size: Number.isFinite(Number(input.proposal.size)) ? Number(input.proposal.size) : null,
      created_by: me.id,
    })
    .select("id")
    .single();
  if (dealErr || !deal) return { error: friendlyError(dealErr?.message ?? "Could not save the deal.") };
  const dealId = (deal as { id: string }).id;
  // Anything that fails after this point removes the deal again (its participants go with it).
  const undo = () => db().from("deals").delete().eq("id", dealId);
  // The audience is optional; it can be uploaded later from the deal.
  if (participants.length) {
    const { error: partErr } = await db().from("deal_participants").insert(participantRows(dealId, participants));
    if (partErr) {
      await undo();
      return { error: friendlyError(partErr.message) };
    }
  }

  const batch = input.days.length > 1 ? randomUUID() : null;
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("bookings")
    .insert(
      input.days.map((d) => ({
        batch_id: batch,
        deal_id: dealId,
        program_name: programName,
        day_number: d.day_number,
        trainer_id: d.trainer_id || null,
        date: d.date,
        start_time: d.start,
        end_time: d.end,
        location: d.location.trim() || null,
        ...contactFields(input.contact),
        audience_id: null,
        function_id: null,
        industry_id: input.industry_id,
        // the column is NOT NULL; a New deal has no per-day content (the booking team can add it when editing a day)
        content: "",
        status: d.trainer_id ? "awaiting_trainer" : "needs_trainer",
        decided_at: d.trainer_id ? now : null,
        same_trainer_pref: input.same_trainer && input.days.length > 1,
        created_by: me.id,
      })),
    )
    .select("id");
  if (error) {
    await undo();
    return { error: friendlyError(error.message) };
  }
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  const rows = (await loadBookings(ids)).sort((a, b) => a.day_number - b.day_number);
  // The request is saved; if it can't be re-read, don't report a failure (that would invite a duplicate).
  if (!rows.length) {
    refresh();
    return { ok: "Request sent. It's on the calendar.", ids };
  }
  const total = dealTotal(valuePerDay, dealDays);
  const headcount = participants.length ? String(participants.length) : "Not provided yet";
  // The request is saved. Audit, bell and emails run after the answer goes back, so sending through Gmail
  // (about a second per email) never keeps Growth waiting. sendEmail still logs every message to email_outbox.
  after(async () => {
    try {
      for (const b of rows) {
        await audit(me.id, "training_requested", b.id, { program: title(b), trainer: b.trainers?.full_name ?? null, deal: dealId, value_per_day: valuePerDay, days: dealDays, participants: participants.length });
        if (b.trainer_id) await emailAssignment(b);
      }
      const open = rows.filter((b) => !b.trainer_id);
      const sameNote = input.same_trainer && open.length > 1;
      // Everyone in Training Excellence (and company admins) is told, the creator included: they may lead TE too.
      await notify(await usersWithRoles("admin", "approver"), {
        title: open.length ? `Trainer needed: ${input.program_name}${rows.length > 1 ? ` (${open.length} of ${rows.length} days)` : ""}` : `New booking: ${input.program_name} — trainer emailed`,
        body: `${me.full_name} requested ${rows.map((b) => `${when(b)}${b.trainers ? ` (${b.trainers.full_name})` : ""}`).join("; ")}${sameNote ? " · same trainer preferred" : ""}`,
        link: `/bookings/${rows[0].id}`,
        email: {
          subject: open.length
            ? `Action needed: assign a trainer — new deal ${input.company_name.trim()} · ${input.program_name} (${rows.length} ${rows.length === 1 ? "day" : "days"})`
            : `New deal booked: ${input.company_name.trim()} · ${input.program_name} — trainer asked to confirm`,
          heading: open.length ? "A new deal needs a trainer" : "A new deal was booked with a trainer",
          step: open.length ? "requested" : "assigned",
          intro: `<b>${esc(me.full_name)}</b> requested ${rows.length > 1 ? `${rows.length} training days` : "a training"}. ${
            open.length ? `Please assign a trainer${rows.length > open.length ? " for the days without one" : ""}.` : "The chosen trainer was emailed to confirm."
          }${sameNote ? " <b>Same trainer preferred for all days.</b>" : ""}`,
          rows: [
            ["Company", esc(input.company_name.trim())],
            ["Program", esc(input.program_name)],
            ["Client contact", `${esc(input.contact.name)} · ${esc(input.contact.email)} · ${esc(input.contact.mobile)}`],
            ...rows.map((b) => [`Day ${b.day_number}`, `${esc(when(b))}${b.location ? ` · ${esc(b.location)}` : ""} · ${b.trainers ? esc(b.trainers.full_name) : "<i>needs a trainer</i>"}`] as [string, string]),
            ["Industry", esc(rows[0].industry?.name ?? "")],
            ["Participants", headcount],
            ["Deal value", `${fmtAmount(valuePerDay)} per day × ${dealDays} ${dealDays === 1 ? "day" : "days"} = <b>${fmtAmount(total)}</b>`],
            ["Training outline", esc(input.proposal.name)],
          ],
          next: [
            ...(open.length ? [`<b>Training Excellence:</b> open the training and assign a trainer to ${open.length === rows.length ? "every day" : `the ${open.length} ${open.length === 1 ? "day" : "days"} without one`}. The trainer is then emailed to confirm.`] : []),
            ...(rows.length > open.length ? ["The chosen trainer was emailed the assignment and asked to confirm. You'll be notified when they answer."] : []),
            participants.length
              ? "The content team sees the deal on Content requests and prepares the content from the training outline and the audience."
              : "The content team sees the deal on Content requests and prepares the content from the training outline. The participant list wasn't provided yet; it can be uploaded on the deal later.",
          ],
          button: open.length ? "Assign a trainer" : "View the training",
        },
      });
      // The content team sees the new deal in the bell and on Content requests, without an email: the only email a
      // new deal sends is Training Excellence's "assign a trainer", so nobody gets two emails for one deal.
      await notify(await usersWithRoles("content"), {
        title: `New content request: ${input.company_name.trim()} — ${input.program_name}`,
        body: `${me.full_name} sent a deal of ${rows.length} ${rows.length === 1 ? "day" : "days"}. Open it to see the ${participants.length ? "audience and training outline" : "training outline"}.`,
        link: `/content/${dealId}`,
      });
    } catch (e) {
      console.error("[createRequest notify]", e instanceof Error ? e.message : e);
    }
  });
  refresh();
  const sent = rows.some((b) => !b.trainer_id) ? "Request sent. Training Excellence was notified and will assign the trainer." : "Request sent. The trainer was emailed to confirm.";
  return { ok: sent, ids: rows.map((b) => b.id) };
}

/* ---------- Assign a trainer to a request ---------- */

// The assign screen, booking team only: every day still waiting for a trainer, every active trainer, and for
// each day whether that trainer is free, already booked or hasn't marked the slot as available.
export async function requestCandidates(bookingId: string) {
  await requireAccess("te.assign");
  const [b] = await loadBookings([bookingId]);
  if (!b) return { error: "Request not found." };
  // Days that already went by can't be assigned, so a training reassigned partway only asks for the days left.
  const days = b.batch_id ? (await loadBatch(b.batch_id)).filter((d) => d.status === "needs_trainer" && d.date >= todayISO()) : [b];
  const r = await trainerStatusesFor(days.map((d) => ({ id: d.id, date: d.date, start: d.start_time.slice(0, 5), end: d.end_time.slice(0, 5) })));
  return {
    trainers: r.trainers,
    days: days.map((d, i) => ({ id: d.id, day_number: d.day_number, date: d.date, start: d.start_time, end: d.end_time, slots: r.days[i].slots, status: r.days[i].status, said: r.days[i].said, on: r.days[i].on, cofacilitatorId: d.cofacilitator_id ?? null, shadowerIds: d.shadower_ids ?? [] })),
  };
}

async function loadBatch(batchId: string) {
  const { data } = await db().from("bookings").select(BOOKING_SELECT).eq("batch_id", batchId).order("day_number");
  return (data ?? []) as BookingRow[];
}

// cofacilitatorId (null for none) and shadowerIds ([] for none): optional, left out to keep the day as it is.
// force: assign them although they are on another training at that time (Training Excellence saw the warning).
type Assignment = { bookingId: string; trainerId: string; force?: boolean; cofacilitatorId?: string | null; shadowerIds?: string[] };
// Who the assignment asks for in the role, or undefined to keep the day's.
const wanted = (a: Assignment | undefined, r: SupportRole): string[] | undefined => {
  if (!a) return undefined;
  if (r === "cofacilitator") return a.cofacilitatorId === undefined ? undefined : a.cofacilitatorId ? [a.cofacilitatorId] : [];
  return a.shadowerIds === undefined ? undefined : [...new Set(a.shadowerIds.filter(Boolean))];
};
const supportUpdate = (a: Assignment | undefined, value: (role: SupportRole) => string[]) =>
  Object.assign({}, ...SUPPORT_ROLES.filter((r) => wanted(a, r) !== undefined).map((r) => supportCols(r, value(r))));
const validAssignment = (a: Assignment) =>
  isUuid(a.bookingId) &&
  isUuid(a.trainerId) &&
  (!a.cofacilitatorId || isUuid(a.cofacilitatorId)) &&
  (a.shadowerIds === undefined || (Array.isArray(a.shadowerIds) && a.shadowerIds.length <= MAX_SHADOWERS && a.shadowerIds.every(isUuid)));

export async function assignTrainer(assignments: Assignment[]) {
  const me = await requireAccess("te.assign");
  if (!assignments.length) return { error: "Choose a trainer." };
  if (!assignments.every(validAssignment)) return { error: "Choose a trainer." };
  if (new Set(assignments.map((a) => a.bookingId)).size !== assignments.length) return { error: "Each day can only get one trainer." };
  const targets = await loadBookings(assignments.map((a) => a.bookingId));
  if (targets.some((b) => b.date < todayISO())) return { error: PAST_DATE + " Change the date first." };
  // Any active trainer, available or not; the database refuses hours they are already booked in unless it was forced.
  const { data: inactive } = await db().from("trainers").select("id").in("id", [...new Set(assignments.map((a) => a.trainerId))]).eq("active", false);
  if (inactive?.length) return { error: "That trainer's profile isn't active any more. Pick another one." };
  // The co-facilitator and shadowers are checked before anything is saved, so a refused one leaves every day as it was.
  const before = new Map(targets.map((b) => [b.id, b]));
  for (const a of assignments) {
    const b = before.get(a.bookingId);
    if (!b) continue;
    const next = (r: SupportRole) => wanted(a, r) ?? supportOf(b, r);
    for (const r of SUPPORT_ROLES)
      for (const id of next(r)) {
        const others = [a.trainerId, ...SUPPORT_ROLES.filter((x) => x !== r).flatMap(next)];
        const bad = supportOf(b, r).includes(id) ? (others.includes(id) ? "One person can't have two roles on the same day." : null) : await supportError(b, r, id, others);
        if (bad) return { error: `Day ${b.day_number}: ${bad}` };
      }
  }
  const done: string[] = [];
  for (const a of assignments) {
    // A fresh assignment starts clean: no reminder sent yet and no comment from a previous trainer.
    const { data, error } = await db()
      .from("bookings")
      .update({ trainer_id: a.trainerId, trainer_forced: a.force === true, status: "awaiting_trainer", approver_id: me.id, decided_at: new Date().toISOString(), reminder_sent_at: null, trainer_comment: null, trainer_responded_at: null, ...supportUpdate(a, (r) => wanted(a, r)!) })
      .eq("id", a.bookingId)
      .eq("status", "needs_trainer")
      .select("id");
    if (error || !data?.length) {
      // all-or-nothing: put back the days already assigned in this request
      for (const id of done) await db().from("bookings").update({ trainer_id: null, trainer_forced: false, status: "needs_trainer", approver_id: null, decided_at: null, ...supportUpdate(assignments.find((x) => x.bookingId === id), (r) => supportOf(before.get(id) ?? {}, r)) }).eq("id", id);
      return { error: error ? friendlyError(error.message) : "This request was already handled. Refresh the page." };
    }
    done.push(a.bookingId);
  }
  const rows = (await loadBookings(done)).sort((a, b) => a.day_number - b.day_number);
  const people = await supportNames([...rows, ...before.values()]);
  for (const b of rows) {
    await audit(me.id, "trainer_assigned", b.id, { program: title(b), trainer: b.trainers?.full_name });
    await emailAssignment(b);
    for (const r of SUPPORT_ROLES) await supportMoved(me.id, b, r, supportOf(before.get(b.id) ?? {}, r), people);
  }
  const names = [...new Set(rows.map((b) => b.trainers?.full_name))].join(", ");
  await notify(await trainingTeam(rows[0], me, { keepAdmin: true }), {
    title: `${me.full_name} assigned ${names} to ${rows[0].program_name}`,
    body: rows.map((b) => `Day ${b.day_number}: ${b.trainers?.full_name}`).join(" · "),
    link: `/bookings/${rows[0].id}`,
    email: {
      subject: `Trainer assigned: ${names} for ${rows[0].program_name} — waiting for confirmation`,
      heading: `${names} was assigned`,
      step: "assigned",
      intro: `<b>${esc(me.full_name)}</b> assigned <b>${esc(names)}</b> to <b>${esc(rows[0].program_name)}</b>.`,
      next: [`<b>${esc(names)}</b> was emailed the assignment and asked to confirm. You'll be notified when they confirm or decline.`],
      rows: rows.map((b) => [`Day ${b.day_number}`, `${esc(when(b))}${b.location ? ` · ${esc(b.location)}` : ""} · ${esc(b.trainers?.full_name ?? "")}${supportLines(b, people).map(([k, v]) => ` · ${k}: ${esc(v)}`).join("")}`] as [string, string]),
      button: "View the training",
    },
  });
  refresh();
  return { ok: rows.length > 1 ? `Assigned ${rows.length} days. The trainer${new Set(rows.map((b) => b.trainer_id)).size > 1 ? "s were" : " was"} emailed to confirm.` : "Assigned. The trainer was emailed to confirm." };
}

/* ---------- The optional co-facilitator and shadowers ---------- */

// After a day's co-facilitator or shadowers changed: log it and tell the people added and removed. `tellStayed`
// also tells the ones who stayed (when the trainer changed around them). `tell` false only logs it (a past day).
async function supportMoved(by: string, b: BookingRow, role: SupportRole, was: string[], names: Map<string, string>, tellStayed = true, tell = true) {
  const now = supportOf(b, role);
  for (const id of was.filter((x) => !now.includes(x))) {
    await audit(by, `${role}_removed`, b.id, { program: title(b), [role]: names.get(id), ...(tell ? {} : { past_day: true }) });
    if (tell) await tellSupport(b, role, id, "removed");
  }
  for (const id of now) {
    if (!was.includes(id)) {
      await audit(by, `${role}_assigned`, b.id, { program: title(b), [role]: names.get(id), ...(tell ? {} : { past_day: true }) });
      if (tell) await tellSupport(b, role, id, "assigned");
    } else if (tellStayed && tell) await tellSupport(b, role, id, "changed");
  }
}

// Training Excellence chooses, changes or removes the co-facilitator of one day ("set"), or adds or removes one of
// its shadowers ("add", "remove"). On a day that already happened it is only recorded; nobody is emailed.
export async function setSupport(fd: FormData) {
  const me = await requireAccess("te.assign");
  const id = String(fd.get("id") ?? "");
  const role = fd.get("role");
  const op = String(fd.get("op") ?? "set");
  const who = String(fd.get("trainer") ?? "") || null;
  if (!isSupportRole(role) || (who && !isUuid(who)) || !["set", "add", "remove"].includes(op) || (op !== "set" && (!who || !SUPPORT[role].many))) return { error: "Choose the person again." };
  const { col, label, verb } = SUPPORT[role];
  const [b] = await loadBookings([id]);
  if (!b) return { error: "Training not found." };
  const past = supportIsPast(b);
  if (!(past ? ["awaiting_trainer", "confirmed"] : ["needs_trainer", "awaiting_trainer", "confirmed"]).includes(b.status)) return { error: `The ${label.toLowerCase()} can't change on a ${b.status === "cancelled" ? "cancelled" : "rejected"} day.` };
  const was = supportOf(b, role);
  const now = op === "add" ? [...new Set([...was, who!])] : op === "remove" ? was.filter((x) => x !== who) : who ? [who] : [];
  const added = now.filter((x) => !was.includes(x));
  const removed = was.filter((x) => !now.includes(x));
  if (!added.length && !removed.length) return { ok: "Nothing changed." };
  if (now.length > MAX_SHADOWERS) return { error: `A day can have up to ${MAX_SHADOWERS} ${label.toLowerCase()}s.` };
  const others = [b.trainer_id, ...SUPPORT_ROLES.filter((x) => x !== role).flatMap((x) => supportOf(b, x))];
  for (const a of added) {
    const bad = await supportError(b, role, a, [...others, ...now.filter((x) => x !== a)]);
    if (bad) return { error: bad };
  }
  const names = await supportNames([b, supportCols(role, now)]);
  // Only if the day didn't change underneath.
  let q = db().from("bookings").update(supportCols(role, now)).eq("id", id).eq("status", b.status);
  if (!SUPPORT[role].many) q = was.length ? q.eq(col, was[0]) : q.is(col, null);
  const { data, error } = await q.select("id");
  if (error) return { error: friendlyError(error.message) };
  if (!data?.length) return { error: "This training changed in the meantime. Refresh the page and try again." };
  await supportMoved(me.id, { ...b, ...supportCols(role, now) }, role, was, names, false, !past);
  refresh();
  revalidatePath(`/bookings/${id}`);
  revalidatePath("/dashboard", "layout");
  const named = (ids: string[]) => ids.map((x) => names.get(x)).filter(Boolean).join(", ");
  if (past) return { ok: added.length ? `${named(added) || `The ${label.toLowerCase()}`} is recorded as ${label.toLowerCase()} on this day. Nobody was emailed.` : `${named(removed) || `The ${label.toLowerCase()}`} was removed from the record. Nobody was emailed.` };
  return { ok: added.length ? `${named(added) || `The ${label.toLowerCase()}`} will ${verb} this day and was emailed.` : `${named(removed) || `The ${label.toLowerCase()}`} was removed and told.` };
}

/* ---------- Assignment email to the trainer ---------- */

async function emailAssignment(b: BookingRow) {
  const hours = (await getSetting("trainer_response", { hours: 48 })).hours;
  await notify([await trainerRecipient(b)], {
    title: `New training assigned: ${trainerTitle(b)}`,
    body: `${when(b)} · ${b.industry?.name ?? ""}. Please confirm.`,
    link: `/me/bookings/${b.id}`,
    email: {
      subject: `Action needed: confirm your new training — ${trainerTitle(b)} on ${fmtDate(b.date, { weekday: "long", day: "numeric", month: "long" })}`,
      heading: "You have a new training to confirm",
      step: "assigned",
      intro: `You have been booked to deliver a training for a client in the <b>${esc(b.industry?.name ?? "")}</b> industry on <b>${esc(fmtDate(b.date))}</b>, ${fmtTime(b.start_time)} – ${fmtTime(b.end_time)}. Please review the details below and <b>confirm that you received this assignment</b> within ${hours} hours.`,
      rows: [...bookingRows(b, true), ...supportLines(b, await supportNames([b])).map(([k, v]) => [k, esc(v)] as [string, string])],
      content: b.content || undefined,
      next: [`Open the training and <b>confirm</b> within ${hours} hours, or decline with a short reason if you can't deliver it.`, "Once you confirm, the team is notified and the training content is shared with you when it's ready."],
      button: "Confirm the assignment",
      extra: `<p style="margin:0 0 16px;font-size:13px;color:#33415C">The calendar invite is attached. Open it to add this training to your calendar.</p>`,
      attachments: [{ filename: "meska-training.ics", content: trainingIcs(b, `${siteUrl()}/me/bookings/${b.id}`), contentType: "text/calendar; charset=utf-8; method=PUBLISH" }],
    },
  });
}

/* ---------- Trainer confirms or declines ---------- */

export async function respondBooking(id: string, accept: boolean, comment: string) {
  return respondBookings([id], accept, comment);
}

// One answer (and one reason) for every day the trainer ticked in My trainings. The team gets one email per training,
// listing its days. Days that were answered, reassigned or cancelled in the meantime are left alone.
export async function respondBookings(ids: string[], accept: boolean, comment: string) {
  const me = await requireTrainer();
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(isUuid)) return { error: "Booking not found." };
  const reason = String(comment ?? "").trim();
  const mine = me.trainer_id ? (await loadBookings([...new Set(ids)])).filter((b) => b.trainer_id === me.trainer_id) : [];
  if (!mine.length) return { error: "Booking not found." };
  const gone = { error: mine.length === 1 ? "This booking no longer needs a response." : "These trainings no longer need a response." };
  const waiting = mine.filter((b) => b.status === "awaiting_trainer");
  if (!waiting.length) return gone;
  if (!accept && !reason) return { error: "Please tell us why you can't take it." };
  if (reason.length > 2000) return { error: "Please keep the comment under 2,000 characters." };
  // A decline puts the training back to "Needs a trainer" so the booking team can reassign it.
  // The status/trainer guard makes a second click, or a cancellation in between, a no-op.
  const now = new Date().toISOString();
  const { data: changed, error } = await db()
    .from("bookings")
    .update(
      accept
        ? { status: "confirmed", trainer_comment: reason || null, trainer_responded_at: now }
        : { status: "needs_trainer", trainer_id: null, approver_id: null, decided_at: null, reminder_sent_at: null, trainer_comment: `${me.full_name} declined: ${reason}`, trainer_responded_at: now },
    )
    .in("id", waiting.map((b) => b.id))
    .eq("status", "awaiting_trainer")
    .eq("trainer_id", me.trainer_id)
    .select("id");
  if (error) return { error: friendlyError(error.message) };
  const done = waiting.filter((b) => changed?.some((c) => c.id === b.id)).sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time));
  if (!done.length) return gone;
  for (const b of done) await audit(me.id, accept ? "booking_confirmed" : "booking_declined", b.id, { comment: reason, program: title(b) });
  const trainings = new Map<string, BookingRow[]>();
  for (const b of done) {
    const key = b.deal_id ?? b.batch_id ?? b.id;
    trainings.set(key, [...(trainings.get(key) ?? []), b]);
  }
  for (const days of trainings.values()) {
    await tellResponse(me, days, accept, reason);
    // A decline takes the trainer off, so a waiting "different trainer" request no longer applies.
    if (!accept) await settleChangeRequests(days[0], null);
  }
  // The last open day was confirmed: the client's welcome email is ready for its manager to approve.
  if (accept)
    after(async () => {
      for (const days of trainings.values()) await alertIfReady(days[0].id);
    });
  refresh();
  const n = done.length;
  const left = ids.length > 1 && n < new Set(ids).size ? " The others no longer needed a response." : "";
  if (n === 1) return { ok: (accept ? "Thank you, the assignment is confirmed." : "Your response was sent.") + left };
  return { ok: (accept ? `Thank you, ${n} training days are confirmed.` : `Your response was sent for ${n} training days. Training Excellence will assign another trainer.`) + left };
}

// Everyone on the training hears the answer: Training Excellence, admins, the Growth requester and the content team.
async function tellResponse(me: CurrentUser, days: BookingRow[], accept: boolean, reason: string) {
  const [b] = days;
  const many = days.length > 1;
  const status = accept ? "confirmed" : "needs_trainer";
  const what = many ? `${b.program_name} — ${days.length} days` : title(b);
  const rows: [string, string][] = many
    ? [
        ["Program", esc(b.program_name)],
        ...days.map((d) => [`Day ${d.day_number}`, `${esc(when(d))}<br>${esc(d.location || "Location to be confirmed")}`] as [string, string]),
        ["Industry", esc(b.industry?.name ?? "—")],
        ["Status", esc(STATUS_LABEL[status])],
      ]
    : bookingRows({ ...b, status });
  await notify(await trainingTeam(b, me), {
    title: accept ? `${me.full_name} confirmed ${what}` : `${me.full_name} declined ${what} — trainer needed`,
    body: accept ? days.map(when).join(" · ") : `Reason: ${reason}. ${many ? "They're" : "It's"} back to “Needs a trainer”.`,
    link: `/bookings/${b.id}`,
    email: accept
      ? {
          subject: many ? `Confirmed: ${me.full_name} will deliver ${what}` : `Confirmed: ${me.full_name} will deliver ${what} on ${fmtDate(b.date, { day: "numeric", month: "short" })}`,
          heading: "The trainer confirmed",
          step: "confirmed",
          intro: `<b>${esc(me.full_name)}</b> confirmed they will deliver ${many ? `these ${days.length} days` : "this training"}.`,
          next: ["The training is scheduled. The trainer will get the content once it's submitted, and the feedback QR code on the day."],
          rows: [...rows, ...(reason ? [["Comment", esc(reason)] as [string, string]] : [])],
          button: "View the training",
        }
      : {
          subject: `Action needed: ${me.full_name} declined ${what} — a new trainer is needed`,
          heading: "The trainer declined",
          step: "requested",
          intro: `<b>${esc(me.full_name)}</b> can't deliver ${many ? `these ${days.length} days. They're` : "this training. It's"} back to <b>Needs a trainer</b>.`,
          next: [`<b>Training Excellence:</b> open the training and assign another trainer${many ? " for each of these days" : ""}. The new trainer is then emailed to confirm.`],
          rows: [...rows, ["Reason", esc(reason)]],
          button: "View the training",
        },
  });
}

/* ---------- Edit ---------- */

function changeTable(changes: { field: string; from: string; to: string }[]) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E1E7F1;border-radius:10px;border-collapse:separate;margin-bottom:18px">
<tr><td style="padding:8px 12px;font-size:11px;color:#5E6B82;text-transform:uppercase">What</td><td style="padding:8px 12px;font-size:11px;color:#5E6B82;text-transform:uppercase">Before</td><td style="padding:8px 12px;font-size:11px;color:#5E6B82;text-transform:uppercase">Now</td></tr>
${changes.map((c) => `<tr><td style="padding:8px 12px;border-top:1px solid #E1E7F1;font-size:13px">${esc(c.field)}</td><td style="padding:8px 12px;border-top:1px solid #E1E7F1;font-size:13px;color:#B9362F;text-decoration:line-through;white-space:pre-wrap">${esc(c.from)}</td><td style="padding:8px 12px;border-top:1px solid #E1E7F1;font-size:13px;color:#0E7C55;font-weight:600;white-space:pre-wrap">${esc(c.to)}</td></tr>`).join("")}
</table>`;
}

// Training Excellence with the access can change (or cancel) any active training; Growth with "Send new deals"
// only their own requests until the trainer confirms. "Edit Growth trainings" also edits (never cancels) any active
// training a Growth member created, confirmed ones included.
const GROWTH_EDITABLE = ["needs_trainer", "awaiting_trainer"];
async function mayChange(me: CurrentUser, b: BookingRow, access: "te.edit" | "te.cancel") {
  if (can(me, access)) return true;
  if (can(me, "growth.new_deal") && GROWTH_EDITABLE.includes(b.status) && b.created_by === me.id) return true;
  return access === "te.edit" && editsGrowthTraining(me, b);
}

// The week (Monday to Sunday) around a date, for the availability strip on the edit form.
function weekOf(date: string) {
  const d = new Date(date + "T00:00:00Z");
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(monday);
    x.setUTCDate(monday.getUTCDate() + i);
    return x.toISOString().slice(0, 10);
  });
}

export type EditTrainerOption = {
  id: string;
  full_name: string;
  title: string | null;
  tier: { name: string; color: string } | null;
  score: number;
  nps: number | null;
  delivered: number;
  skills: string[];
  industries: string[];
  current: boolean;
  available: boolean; // marked this date and time as available, or said so for this training
  booked: boolean; // on another training then; can still be picked
  // free slots that week (this training's own slot counts as free)
  week: { date: string; morning: boolean; evening: boolean }[];
};

// The trainer already holds these slots (they may have been assigned without marking them as available).
const sameSlots = (b: BookingRow, w: { date: string; start: string; end: string }) =>
  w.date === b.date && slotsFor(w.start, w.end).join() === slotsFor(b.start_time.slice(0, 5), b.end_time.slice(0, 5)).join();

function editWhenError(b: BookingRow, input: { date: string; start: string; end: string }) {
  if (!DATE.test(input?.date ?? "") || !TIME.test(input?.start ?? "") || !TIME.test(input?.end ?? "") || input.end <= input.start) return "Check the date and time.";
  if (!slotsFor(input.start, input.end).length) return "The time must fall within Morning (9 AM – 5 PM) or Evening (6 PM – 11 PM).";
  if (input.date !== b.date && input.date < todayISO()) return PAST_DATE;
  return null;
}

// Edit training, for Growth: whether the assigned trainer can still make the new date and time, and whether
// another trainer could take it. Yes or no only; Growth never sees who is free.
export async function editAvailability(bookingId: string, input: { date: string; start: string; end: string }) {
  const me = await requireRole("admin", "approver", "growth");
  const [b] = await loadBookings([bookingId]);
  if (!b || !(await mayChange(me, b, "te.edit"))) return { error: "Booking not found." };
  const bad = editWhenError(b, input);
  if (bad) return { error: bad };
  const when = { date: input.date, start: input.start, end: input.end };
  const [free, others] = await Promise.all([
    b.trainer_id ? searchTrainers({ ...when, audienceId: "", functionId: "", industryId: "", skillIds: [], excludeBookingId: b.id }) : null,
    assignableTrainers(when, b.id),
  ]);
  return {
    // null when the day has no trainer yet
    trainerFree: free ? sameSlots(b, when) || free.matches.some((t) => t.id === b.trainer_id) : null,
    otherFree: others.some((t) => t.id !== b.trainer_id),
  };
}

// Edit training, booking team only: every active trainer, those already booked at the new date and time last, with their profile summary and
// their free slots that week, so the person editing can keep the trainer or pick another one.
export async function editTrainerOptions(bookingId: string, input: { date: string; start: string; end: string }) {
  const me = await requireAccess("te.edit");
  const [b] = await loadBookings([bookingId]);
  if (!b || !(await mayChange(me, b, "te.edit"))) return { error: "Booking not found." };
  const bad = editWhenError(b, input);
  if (bad) return { error: bad };
  // The audience is the participant list, so it is not matched.
  const r = await searchTrainers({ date: input.date, start: input.start, end: input.end, audienceId: "", functionId: "", industryId: "", skillIds: [], excludeBookingId: b.id, anyAvailability: true, bookedToo: true });
  const booked = new Set(r.bookedIds ?? []);
  const { data: saidRows } = await db().from("training_availability").select("session_id, trainer_id, date, start_time, end_time").eq("session_id", b.id);
  const said = new Set(((saidRows ?? []) as SaidRow[]).filter((x) => saidFits(x, { date: input.date, start_time: input.start, end_time: input.end })).map((x) => x.trainer_id));
  const ids = r.matches.map((t) => t.id);
  const days = weekOf(input.date);
  type Slot = { trainer_id: string; date: string; slot: string; booking_id?: string };
  let avail: Slot[] = [];
  let locks: Slot[] = [];
  if (ids.length) {
    const [a, l] = await Promise.all([
      db().from("availability").select("trainer_id, date, slot").in("trainer_id", ids).gte("date", days[0]).lte("date", days[6]),
      db().from("booking_locks").select("trainer_id, date, slot, booking_id").in("trainer_id", ids).gte("date", days[0]).lte("date", days[6]),
    ]);
    avail = (a.data ?? []) as Slot[];
    locks = (l.data ?? []) as Slot[];
  }
  const free = new Set(avail.map((a) => `${a.trainer_id}|${a.date}|${a.slot}`));
  for (const l of locks) if (l.booking_id !== b.id) free.delete(`${l.trainer_id}|${l.date}|${l.slot}`);
  const trainers: EditTrainerOption[] = r.matches.map((t) => ({
    id: t.id,
    full_name: t.full_name,
    title: t.title,
    tier: t.tier ? { name: t.tier.name, color: t.tier.color } : null,
    score: t.total,
    nps: t.feedback.npsResponses ? t.feedback.nps : null,
    delivered: t.delivered,
    skills: t.skills.map((s) => s.name).slice(0, 4),
    industries: t.lookups.filter((l) => l.kind === "industry").map((l) => l.name).slice(0, 3),
    current: t.id === b.trainer_id,
    available: said.has(t.id) || (r.freeIds?.includes(t.id) ?? true),
    booked: booked.has(t.id),
    week: days.map((date) => ({ date, morning: free.has(`${t.id}|${date}|morning`), evening: free.has(`${t.id}|${date}|evening`) })),
  }));
  // the current trainer first, then those who said they're available for this training, then those who marked the time,
  // then by score, the ones already booked last (searchTrainers sorts)
  trainers.sort((x, y) => Number(y.current) - Number(x.current) || Number(said.has(y.id)) - Number(said.has(x.id)));
  return { trainers, currentFree: !b.trainer_id || (ids.includes(b.trainer_id) && !booked.has(b.trainer_id)), week: days };
}

export async function editBooking(fd: FormData) {
  after(sendShootingAlerts); // a day with a shooting booked warns the shooting crew at once
  const me = await requireRole("admin", "approver", "growth");
  const id = String(fd.get("id"));
  const [b] = await loadBookings([id]);
  if (!b || !(await mayChange(me, b, "te.edit"))) return { error: "Booking not found." };
  if (!ACTIVE.includes(b.status)) return { error: "Only active bookings can be edited." };
  // Editing a day changes its date, time and location (and, for older requests without a deal, its content).
  // The program name belongs to the whole training and the day number follows the dates, so neither is typed here.
  const next = {
    date: String(fd.get("date")),
    start_time: String(fd.get("start")),
    end_time: String(fd.get("end")),
    location: String(fd.get("location") ?? "").trim() || null,
    content: b.deal_id || !fd.has("content") ? b.content : String(fd.get("content") ?? "").replace(/\r\n/g, "\n").trim(),
  };
  if (!DATE.test(next.date) || !TIME.test(next.start_time) || !TIME.test(next.end_time) || next.end_time <= next.start_time) return { error: "Check the date and time." };
  if (!slotsFor(next.start_time, next.end_time).length) return { error: "The time must fall within Morning (9 AM – 5 PM) or Evening (6 PM – 11 PM)." };
  if (next.date !== b.date && next.date < todayISO()) return { error: PAST_DATE };
  // A deal (or multi-day training) never has two days on the same date.
  if (next.date !== b.date && (b.deal_id || b.batch_id)) {
    const q = db().from("bookings").select("day_number").neq("id", b.id).neq("status", "cancelled").eq("date", next.date);
    const { data: other } = await (b.deal_id ? q.eq("deal_id", b.deal_id) : q.eq("batch_id", b.batch_id!)).limit(1);
    const o = (other ?? [])[0] as { day_number: number } | undefined;
    if (o) return { error: `Day ${o.day_number} of this training is already on that date. Each training day needs its own date.` };
  }

  // The trainer, for the booking team: "keep" (or nothing sent) keeps the current one, "none" leaves the day to
  // assign later, an id picks any active trainer. One already booked at the new date and time needs force=1 (the form warned).
  // Growth never picks: the trainer stays, unless they aren't free in the new slots, in which case the
  // day goes back to Training Excellence to assign someone.
  const pick = String(fd.get("trainer_id") ?? "keep");
  const growthOnly = !can(me, "te.edit");
  let trainerId: string | null = b.trainer_id;
  if (growthOnly) {
    if (pick !== "keep") return { error: "Training Excellence assigns the trainer. To ask for a different one, use “Request a change”." };
  } else if (pick === "none") trainerId = null;
  else if (pick !== "keep") {
    if (!isUuid(pick)) return { error: "Choose the trainer again." };
    trainerId = pick;
  }
  const timeChanged = next.date !== b.date || next.start_time.slice(0, 5) !== b.start_time.slice(0, 5) || next.end_time.slice(0, 5) !== b.end_time.slice(0, 5);
  let released = false;
  let forced = false;
  // The booking team was told this trainer is on another training then, and keeps or picks them anyway.
  if (trainerId && !growthOnly && fd.get("force") === "1" && (trainerId !== b.trainer_id || timeChanged)) {
    const { data: t } = await db().from("trainers").select("id").eq("id", trainerId).eq("active", true).maybeSingle();
    if (!t) return { error: "That trainer's profile isn't active. Pick another one." };
    forced = true;
  } else if (trainerId && (trainerId !== b.trainer_id || (timeChanged && !sameSlots(b, { date: next.date, start: next.start_time, end: next.end_time })))) {
    const r = await searchTrainers({ date: next.date, start: next.start_time, end: next.end_time, audienceId: "", functionId: "", industryId: "", skillIds: [], excludeBookingId: b.id, anyAvailability: !growthOnly });
    if (!r.matches.some((t) => t.id === trainerId)) {
      if (!growthOnly)
        return {
          error:
            trainerId !== b.trainer_id
              ? "That trainer is already booked at this date and time. Pick another one."
              : `${b.trainers?.full_name ?? "The trainer"} is already booked at the new date and time. Pick another trainer from the list.`,
        };
      trainerId = null;
      released = true;
    }
  }
  const trainerChanged = trainerId !== b.trainer_id;
  const clashRole = trainerId ? SUPPORT_ROLES.find((r) => supportOf(b, r).includes(trainerId)) : undefined;
  if (clashRole) return { error: `That trainer is the ${SUPPORT[clashRole].label.toLowerCase()} of this day. Remove them from that first.` };
  // Co-facilitators and shadowers stay on the day even if they're on another training at the new time.
  const dropped: { role: SupportRole; id: string }[] = [];
  const isDropped = (r: SupportRole, who: string) => dropped.some((d) => d.role === r && d.id === who);
  const people = await supportNames([b]);

  const fields: [string, string, string][] = [
    ["Date", fmtDate(b.date), fmtDate(next.date)],
    ["Time", `${fmtTime(b.start_time)} – ${fmtTime(b.end_time)}`, `${fmtTime(next.start_time)} – ${fmtTime(next.end_time)}`],
    ["Location", b.location ?? "—", next.location ?? "—"],
    ["Content", b.content || "—", next.content || "—"],
  ];
  const changes = fields.filter(([, a, c]) => a !== c).map(([field, from, to]) => ({ field, from, to }));
  let newTrainerName: string | null = null;
  if (trainerChanged && trainerId) {
    const { data: t } = await db().from("trainers").select("full_name").eq("id", trainerId).maybeSingle();
    newTrainerName = (t as { full_name: string } | null)?.full_name ?? "the new trainer";
  }
  if (trainerChanged) changes.push({ field: "Trainer", from: b.trainers?.full_name ?? "Not assigned", to: newTrainerName ?? "Not assigned (Training Excellence will assign)" });
  for (const d of dropped) changes.push({ field: SUPPORT[d.role].label, from: people.get(d.id) ?? "—", to: "Removed (already booked then)" });
  if (!changes.length) return { ok: "Nothing changed." };

  // A new trainer, or a new date or time for a trainer who had confirmed, goes back to the trainer to confirm.
  const reconfirm = !!trainerId && (trainerChanged || (timeChanged && b.status === "confirmed"));
  const now = new Date().toISOString();
  const update = {
    ...next,
    ...Object.assign({}, ...SUPPORT_ROLES.filter((r) => dropped.some((d) => d.role === r)).map((r) => supportCols(r, supportOf(b, r).filter((x) => !isDropped(r, x))))),
    ...(trainerChanged || timeChanged ? { trainer_forced: forced } : {}),
    ...(trainerChanged ? { trainer_id: trainerId, approver_id: trainerId && !growthOnly ? me.id : null } : {}),
    ...(trainerChanged || reconfirm
      ? { status: trainerId ? "awaiting_trainer" : "needs_trainer", decided_at: trainerId ? now : null, reminder_sent_at: null, trainer_comment: null, trainer_responded_at: null }
      : {}),
  };
  // Only if nothing changed underneath (e.g. a trainer was assigned while Growth was editing).
  let q = db().from("bookings").update(update).eq("id", id).eq("status", b.status);
  q = b.trainer_id ? q.eq("trainer_id", b.trainer_id) : q.is("trainer_id", null);
  const { data: saved, error } = await q.select("id");
  if (error) return { error: friendlyError(error.message) };
  if (!saved?.length) return { error: "This booking changed while you were editing. Refresh the page and try again." };
  // Day 1 is always the earliest day: a day moved before or after another one swaps numbers with it.
  if (timeChanged && (b.deal_id || b.batch_id)) {
    const g = db().from("bookings").select("id, date, start_time, day_number");
    const { data: group } = await (b.deal_id ? g.eq("deal_id", b.deal_id) : g.eq("batch_id", b.batch_id!));
    for (const r of renumberByDate((group ?? []) as { id: string; date: string; start_time: string; day_number: number }[]))
      await db().from("bookings").update({ day_number: r.day_number }).eq("id", r.id);
  }
  await audit(me.id, "booking_edited", id, { changes, program: title(b) });
  if (trainerChanged) {
    if (b.trainer_id) await audit(me.id, "trainer_removed", id, { program: title(b), trainer: b.trainers?.full_name });
    if (trainerId) await audit(me.id, "trainer_assigned", id, { program: title(b), trainer: newTrainerName });
  }
  const [fresh] = await loadBookings([id]);
  if (!fresh) return { ok: "Saved." };
  const renumbered = fresh.day_number !== b.day_number;
  if (renumbered) changes.push({ field: "Day number", from: `Day ${b.day_number}`, to: `Day ${fresh.day_number} (days follow the dates)` });

  for (const r of SUPPORT_ROLES)
    for (const who of supportOf(b, r)) {
      if (!isDropped(r, who)) await tellSupport(fresh, r, who, "changed");
      else {
        await audit(me.id, `${r}_removed`, id, { program: title(b), [r]: people.get(who) });
        await tellSupport(b, r, who, "removed");
      }
    }
  if (timeChanged) for (const who of fresh.backup_ids ?? []) await tellBackup(who, "changed", [b2bBackupNews(fresh)]);
  // The previous trainer is told they're off it (the invite is withdrawn from their calendar).
  if (trainerChanged && b.trainer_id) await emailTrainerRemoved(b, me.full_name);
  // A new trainer gets the full assignment email; the same trainer gets what changed.
  const trainerChanges = changes.filter((c) => c.field !== "Trainer" && !SUPPORT_ROLES.some((r) => SUPPORT[r].label === c.field));
  if (trainerChanged && fresh.trainer_id) await emailAssignment(fresh);
  else if (fresh.trainer_id && trainerChanges.length) {
    const hours = (await getSetting("trainer_response", { hours: 48 })).hours;
    const day = fmtDate(fresh.date, { weekday: "long", day: "numeric", month: "long" });
    await notify([await trainerRecipient(fresh)], {
      title: reconfirm ? `New date — please confirm: ${trainerTitle(fresh)}` : `Training updated: ${trainerTitle(fresh)}`,
      body: trainerChanges.map((c) => `${c.field}: ${c.from} → ${c.to}`).join(" · "),
      link: `/me/bookings/${id}`,
      email: {
        subject: reconfirm ? `Action needed: confirm the new date of ${trainerTitle(fresh)} (now ${day})` : `Training details changed: ${trainerTitle(fresh)} on ${day}`,
        heading: reconfirm ? "The date or time of your training changed" : "Your training details changed",
        step: stepFor(fresh),
        intro: `<b>${esc(me.full_name)}</b> changed ${trainerChanges.length === 1 ? "one detail" : `${trainerChanges.length} details`} of this training. The table shows each change, before and now.`,
        extra: changeTable(trainerChanges),
        rows: bookingRows(fresh, true),
        next: reconfirm
          ? [`Open the training and <b>confirm the new date and time</b> within ${hours} hours, or decline if you can no longer deliver it.`, "Open the attached calendar invite to update the event in your calendar."]
          : ["Nothing else is needed from you. Open the attached calendar invite to update the event in your calendar."],
        button: reconfirm ? "Confirm the new date" : "View the training",
        // the updated invite replaces the one they already added to their calendar
        attachments: [{ filename: "meska-training.ics", content: trainingIcs(fresh, `${siteUrl()}/me/bookings/${id}`), contentType: "text/calendar; charset=utf-8; method=PUBLISH" }],
      },
    });
  }

  const summary = changes.map((c) => `${c.field}: ${c.from} → ${c.to}`).join(" · ");
  const trainerName = esc(fresh.trainers?.full_name ?? "The trainer");
  const teamNext =
    trainerChanged && fresh.trainer_id
      ? [`<b>${esc(newTrainerName ?? "The new trainer")}</b> was emailed the assignment and asked to confirm. You'll be notified when they answer.`]
      : trainerChanged
        ? ["Training Excellence needs to assign a new trainer for this day."]
        : reconfirm
          ? [`<b>${trainerName}</b> was asked to confirm the new date and time. You'll be notified when they answer.`]
          : fresh.trainer_id
            ? [`<b>${trainerName}</b> was told about the change. Nothing else is needed.`]
            : ["This day still needs a trainer. Training Excellence will assign one."];
  // Training Excellence must act when the day lost its trainer; the subject says so first.
  const needsTrainer = trainerChanged && !fresh.trainer_id;
  // "Trainer needed" already says the trainer came off, so the list names what was edited.
  const what = changes.filter((c) => c.field !== "Day number" && !(needsTrainer && c.field === "Trainer")).map((c) => c.field.toLowerCase()).join(", ") || "details";
  const dayName = `${fresh.program_name} — Day ${fresh.day_number} (${fmtDate(fresh.date, { weekday: "short", day: "numeric", month: "short" })})`;
  const byGrowth = me.role === "growth";
  await notify(await trainingTeam(fresh, me, { keepAdmin: trainerChanged && !!fresh.trainer_id }), {
    title: `${needsTrainer ? "Trainer needed — " : ""}${byGrowth ? "Growth changed" : "Changed"} ${what}: ${dayName}`,
    body: summary,
    link: `/bookings/${id}`,
    email: {
      subject: `${needsTrainer ? "Action needed: assign a trainer — " : ""}${byGrowth ? "Growth changed the" : "Changed the"} ${what} of ${dayName}`,
      heading: needsTrainer ? "A training day needs a new trainer" : trainerChanged ? "The trainer of a training day changed" : byGrowth ? "Growth changed a training day" : "A training day was changed",
      step: stepFor(fresh),
      intro: `<b>${esc(me.full_name)}</b>${byGrowth ? " (Growth)" : ""} changed ${changes.length === 1 ? "one detail" : `${changes.length} details`} of <b>${esc(dayName)}</b>. The table shows each change, before and now.${renumbered ? ` The days of this training are numbered in date order, so this day is now <b>Day ${fresh.day_number}</b>.` : ""}`,
      extra: changeTable(changes),
      rows: bookingRows(fresh),
      next: teamNext,
      button: "View the training",
    },
  });
  if (trainerChanged) await settleChangeRequests(b, me);
  refresh();
  revalidatePath(`/bookings/${id}`);
  if (released) return { ok: `Saved. ${b.trainers?.full_name ?? "The trainer"} isn't free at the new date and time, so the day went back to Training Excellence to assign a trainer. Everyone was notified.` };
  if (trainerChanged && fresh.trainer_id) return { ok: `Saved. ${newTrainerName} was emailed to confirm, and the team was notified.` };
  if (reconfirm) return { ok: "Saved. The trainer was asked to confirm the new date and time, and the team was notified." };
  return { ok: fresh.trainer_id ? "Saved. The trainer and the team were notified of the changes." : "Saved. The team was notified of the changes." };
}

// Tells a trainer they are no longer on a training day and withdraws the calendar invite.
async function emailTrainerRemoved(d: BookingRow, by: string) {
  await notify([await trainerRecipient(d)], {
    title: `You are no longer assigned: ${trainerTitle(d)}`,
    body: when(d),
    link: "/me/bookings",
    email: {
      subject: `You're no longer assigned: ${trainerTitle(d)} on ${fmtDate(d.date, { weekday: "long", day: "numeric", month: "long" })}`,
      heading: "You've been taken off a training",
      intro: `<b>${esc(by)}</b> changed the plan of this training, so you are no longer assigned to it. The slot is free again in your calendar.`,
      rows: bookingRows(d, true),
      next: ["Nothing is needed from you. Open the attached file to remove the event from your calendar."],
      attachments: [{ filename: "meska-training-cancelled.ics", content: trainingIcs(d, `${siteUrl()}/me/bookings`, true), contentType: "text/calendar; charset=utf-8; method=CANCEL" }],
    },
  });
}

/* ---------- Client contact (whole request) ---------- */

// The booking team, or the Growth member who made the request, can correct the client contact for every day of it.
export async function updateContact(fd: FormData) {
  const me = await requireRole("admin", "approver", "growth");
  const id = String(fd.get("id"));
  const [b] = await loadBookings([id]);
  if (!b || !(can(me, "te.edit") || (can(me, "growth.new_deal") && b.created_by === me.id))) return { error: "Booking not found." };
  const c = { name: String(fd.get("contact_name") ?? ""), email: String(fd.get("contact_email") ?? ""), mobile: String(fd.get("contact_mobile") ?? "") };
  const ce = contactError(c);
  if (ce) return { error: ce };
  const q = db().from("bookings").update(contactFields(c));
  const { error } = await (b.batch_id ? q.eq("batch_id", b.batch_id) : q.eq("id", id));
  if (error) return { error: friendlyError(error.message) };
  await audit(me.id, "client_contact_updated", id, { program: b.program_name, contact: contactFields(c) });
  const contactLine = `${esc(c.name.trim())} · ${esc(c.email.trim())} · ${esc(c.mobile.trim())}`;
  await notify(await trainingTeam(b, me), {
    title: `Client contact updated: ${b.program_name}`,
    body: `${c.name.trim()} · ${c.email.trim()} · ${c.mobile.trim()}`,
    link: `/bookings/${id}`,
    email: {
      subject: `Client contact changed for ${b.program_name}: now ${c.name.trim()}`,
      heading: "The client point of contact changed",
      intro: `<b>${esc(me.full_name)}</b> updated the client contact for ${b.batch_id ? "every day of " : ""}this training. Use the new contact from now on.`,
      next: ["Nothing else is needed. The trainer doesn't see the client contact."],
      rows: [["Program", esc(b.program_name)], ["Client contact", contactLine]],
      button: "View the training",
    },
  });
  revalidatePath(`/bookings/${id}`);
  return { ok: b.batch_id ? "Client contact saved for every day of this request." : "Client contact saved." };
}

/* ---------- Cancel ---------- */

export async function cancelBooking(fd: FormData) {
  after(sendShootingAlerts); // a day with a shooting booked warns the shooting crew at once
  const me = await requireRole("admin", "approver", "growth");
  const id = String(fd.get("id"));
  const reason = String(fd.get("reason") ?? "").replace(/\r\n/g, "\n").trim();
  const [b] = await loadBookings([id]);
  if (!b || !(await mayChange(me, b, "te.cancel"))) return { error: "Booking not found." };
  const r = await cancelDay(me, b, reason);
  if ("error" in r) return r;
  await notifyCancelled(me, [r]);
  await settleChangeRequests(b, me);
  refresh();
  revalidatePath(`/bookings/${id}`);
  return { ok: "Cancelled. The trainer and the team were notified, and the reason is in the activity log." };
}

type Canceller = { id: string; full_name: string; role: string };
type CancelledDay = { b: BookingRow; reason: string; shortNotice: boolean };

// Cancels one day and tells its trainer. The team is told once for all the days (notifyCancelled).
async function cancelDay(me: Canceller, b: BookingRow, reason: string): Promise<CancelledDay | { error: string }> {
  const id = b.id;
  if (!ACTIVE.includes(b.status)) return { error: "This booking is not active." };
  const rule = await getSetting("cancellation", { notice_hours: 48, min_reason_chars: 150 });
  const hoursLeft = (cairoStart(b.date, b.start_time).getTime() - Date.now()) / 3_600_000;
  const shortNotice = hoursLeft < rule.notice_hours;
  if (shortNotice && reason.length < rule.min_reason_chars)
    return { error: `This training starts in under ${rule.notice_hours} hours, so a detailed reason is required (at least ${rule.min_reason_chars} characters; you wrote ${reason.length}).` };
  if (!shortNotice && reason.length < 10) return { error: "Please add a short reason for the cancellation." };
  // Guarded on the state that was checked, so a double submit or a concurrent assignment can't slip through.
  let q = db().from("bookings").update({ status: "cancelled", cancel_reason: reason, cancelled_by: me.id, cancelled_at: new Date().toISOString() }).eq("id", id).eq("status", b.status);
  q = b.trainer_id ? q.eq("trainer_id", b.trainer_id) : q.is("trainer_id", null);
  const { data: cancelled, error } = await q.select("id");
  if (error) return { error: friendlyError(error.message) };
  if (!cancelled?.length) return { error: "This booking changed in the meantime. Refresh the page and try again." };
  await audit(me.id, "booking_cancelled", id, { reason, short_notice: shortNotice, hours_before: Math.round(hoursLeft), program: title(b) });
  for (const r of SUPPORT_ROLES) for (const who of supportOf(b, r)) await tellSupport({ ...b, status: "cancelled" }, r, who, "cancelled");
  if (b.date >= todayISO()) for (const who of b.backup_ids ?? []) await tellBackup(who, "cancelled", [b2bBackupNews(b)]);
  // The trainer only hears that it was cancelled; the reason goes to the team and the log.
  if (b.trainer_id) {
    await notify([await trainerRecipient(b)], {
      title: `Training cancelled: ${trainerTitle(b)}`,
      body: when(b),
      link: `/me/bookings`,
      email: {
        subject: `Cancelled: ${trainerTitle(b)} on ${fmtDate(b.date, { weekday: "long", day: "numeric", month: "long" })}`,
        heading: "Your training was cancelled",
        intro: "The following training has been cancelled. The slot is free again in your calendar.",
        next: ["Nothing is needed from you. Open the attached file to remove the event from your calendar."],
        rows: bookingRows({ ...b, status: "cancelled" }, true),
        // opening it removes the event from their calendar
        attachments: [{ filename: "meska-training-cancelled.ics", content: trainingIcs(b, `${siteUrl()}/me/bookings`, true), contentType: "text/calendar; charset=utf-8; method=CANCEL" }],
      },
    });
  }
  return { b, reason, shortNotice };
}

// One message to everyone on the training (admins, Training Excellence, the Growth requester, the content team),
// with the reason, however many days were cancelled.
async function notifyCancelled(me: Canceller, days: CancelledDay[]) {
  if (!days.length) return;
  const first = days[0].b;
  const shortNotice = days.some((d) => d.shortNotice);
  const label = days.length > 1 ? `${first.program_name} (${days.length} days)` : title(first);
  const hadTrainer = days.some((d) => d.b.trainer_id);
  await notify(await trainingTeam(first, me), {
    title: `${shortNotice ? "Short-notice cancellation" : "Training cancelled"}: ${label}`,
    body: `${me.full_name}: ${days[0].reason}`,
    link: `/bookings/${first.id}`,
    email: {
      subject: `${shortNotice ? "Short-notice cancellation" : "Cancelled"}: ${label}${first.trainers ? ` (trainer ${first.trainers.full_name})` : ""}`,
      heading: shortNotice ? "A training was cancelled at short notice" : "A training was cancelled",
      intro: `<b>${esc(me.full_name)}</b> cancelled ${days.length > 1 ? `${days.length} days of this training` : "this training"}${shortNotice ? " at short notice" : ""}.${hadTrainer ? " The trainer was told." : ""}`,
      rows: [
        ["Program", esc(first.program_name)],
        ...days.map((d) => [`Day ${d.b.day_number}`, `${esc(when(d.b))}${d.b.trainers ? ` · ${esc(d.b.trainers.full_name)}` : ""}`] as [string, string]),
        ["Reason", esc(days[0].reason)],
      ],
      next: ["Nothing else is needed. The cancelled days stay on record with the reason in the activity log."],
      button: "View the training",
    },
  });
}

/* ---------- Materials ---------- */

export async function createMaterialUpload(bookingId: string, fileName: string) {
  await requireRole("admin");
  if (!(await loadBookings([bookingId])).length) return { error: "Booking not found." };
  const bad = checkFile(fileName);
  if (bad) return { error: bad };
  const safe = safeName(fileName);
  const path = `${bookingId}/${Date.now()}-${safe}`;
  const { data, error } = await db().storage.from("materials").createSignedUploadUrl(path);
  if (error) return { error: error.message };
  return { path, token: data.token };
}

export async function recordMaterial(bookingId: string, path: string, fileName: string, size: number) {
  const me = await requireRole("admin");
  const [b] = await loadBookings([bookingId]);
  if (!b) return { error: "Booking not found." };
  if (!path.startsWith(bookingId + "/") || path.includes("..") || path.slice(bookingId.length + 1).startsWith("brief-")) return { error: "Invalid upload." };
  if (checkFile(path)) return { error: "Invalid upload." };
  const { error } = await db().from("booking_materials").insert({ booking_id: bookingId, file_path: path, file_name: fileName.slice(0, 200), size_bytes: Number.isFinite(size) ? size : null, uploaded_by: me.id });
  if (error) return { error: friendlyError(error.message) };
  await audit(me.id, "material_uploaded", bookingId, { file: fileName, program: title(b) });
  if (["awaiting_trainer", "confirmed"].includes(b.status)) {
    await notify([await trainerRecipient(b)], {
      title: `New material for ${trainerTitle(b)}`,
      body: fileName,
      link: `/me/bookings/${bookingId}`,
      email: {
        subject: `New material for ${trainerTitle(b)} on ${fmtDate(b.date, { day: "numeric", month: "long" })}: ${fileName}`,
        heading: "New material for your training",
        intro: `New material is ready for your training on <b>${esc(fmtDate(b.date))}</b>: <b>${esc(fileName)}</b>.`,
        rows: bookingRows(b, true),
        next: ["Download the material and review it before the training."],
        button: "Download the material",
      },
    });
  }
  revalidatePath(`/bookings/${bookingId}`);
  return { ok: `Uploaded ${fileName}.` };
}

export async function deleteMaterial(fd: FormData) {
  await requireRole("admin");
  const id = String(fd.get("id"));
  if (!isUuid(id)) return;
  const { data } = await db().from("booking_materials").select("*").eq("id", id).maybeSingle();
  const m = data as { file_path: string; booking_id: string } | null;
  if (!m) return;
  const { error } = await db().from("booking_materials").delete().eq("id", id);
  if (error) throw new Error(friendlyError(error.message));
  await db().storage.from("materials").remove([m.file_path]);
  revalidatePath(`/bookings/${m.booking_id}`);
  revalidatePath(`/me/bookings/${m.booking_id}`);
}

export async function materialLink(id: string) {
  const me = await requireUser();
  if (!isUuid(id)) return { error: "File not found." };
  const { data } = await db().from("booking_materials").select("file_path, file_name, bookings(trainer_id)").eq("id", id).maybeSingle();
  const m = data as unknown as { file_path: string; file_name: string; bookings: { trainer_id: string | null } | null } | null;
  if (!m) return { error: "File not found." };
  if (me.role === "trainer" && (!me.trainer_id || m.bookings?.trainer_id !== me.trainer_id)) return { error: "File not found." };
  // the saved name only if it is a plain, allowed name; otherwise the stored object's own name
  // Keeps non-Latin names (e.g. Arabic) and drops only characters that are unsafe in a file name.
  const name = checkFile(m.file_name) ? m.file_path.split("/").pop()! : m.file_name.replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, "_").trim() || m.file_path.split("/").pop()!;
  const { data: s, error } = await db().storage.from("materials").createSignedUrl(m.file_path, 300, { download: name });
  if (error) return { error: error.message };
  return { url: s.signedUrl };
}

/* ---------- Deal proposal ---------- */

// The Meska team only (the content team reads the proposal to write the content); trainers never see the commercial side of a deal.
// preview opens the file in the browser (PDFs show inline) instead of downloading it.
export async function proposalLink(dealId: string, preview = false) {
  await requireAccess("te.deal_value", "growth.deal_value", "content.view");
  if (!isUuid(dealId)) return { error: "File not found." };
  const { data } = await db().from("deals").select("proposal_path, proposal_name").eq("id", dealId).maybeSingle();
  const d = data as { proposal_path: string; proposal_name: string } | null;
  if (!d) return { error: "File not found." };
  const stored = d.proposal_path.split("/").pop()!;
  const name = proposalFileError(d.proposal_name) ? stored : d.proposal_name.replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, "_").trim() || stored;
  const { data: s, error } = await db().storage.from("proposals").createSignedUrl(d.proposal_path, 300, preview === true ? undefined : { download: name });
  if (error) return { error: error.message };
  return { url: s.signedUrl };
}

/* ---------- A whole training: reassign or cancel ---------- */

// Every day of the training this booking belongs to: its deal, else its batch, else just itself.
async function trainingDays(b: BookingRow) {
  if (!b.deal_id && !b.batch_id) return [b];
  const q = db().from("bookings").select(BOOKING_SELECT);
  const { data } = await (b.deal_id ? q.eq("deal_id", b.deal_id) : q.eq("batch_id", b.batch_id!)).order("day_number");
  return (data ?? []) as BookingRow[];
}

function refreshTraining() {
  refresh();
  revalidatePath("/dashboard", "layout");
  revalidatePath("/bookings", "layout");
}

// Takes the trainer off the days still to come. The days go back to "Needs a trainer", ready for assignTrainer.
export async function reassignTraining(fd: FormData) {
  const me = await requireAccess("te.assign");
  const [b] = await loadBookings([String(fd.get("id"))]);
  if (!b) return { error: "Training not found." };
  const today = todayISO();
  const targets = (await trainingDays(b)).filter((d) => d.trainer_id && !d.finished_at && d.date >= today && ["awaiting_trainer", "confirmed"].includes(d.status));
  if (!targets.length) return { error: "No upcoming day has a trainer to replace." };
  const released: BookingRow[] = [];
  let failure: string | null = null;
  for (const d of targets) {
    const { data, error } = await db()
      .from("bookings")
      .update({ status: "needs_trainer", trainer_id: null, approver_id: null, decided_at: null, reminder_sent_at: null, trainer_comment: null, trainer_responded_at: null })
      .eq("id", d.id)
      .eq("status", d.status)
      .eq("trainer_id", d.trainer_id!)
      .select("id");
    if (error) {
      failure = friendlyError(error.message);
      break;
    }
    if (data?.length) released.push(d);
  }
  for (const d of released) {
    await audit(me.id, "trainer_removed", d.id, { program: title(d), trainer: d.trainers?.full_name });
    await notify([await trainerRecipient(d)], {
      title: `You are no longer assigned: ${trainerTitle(d)}`,
      body: when(d),
      link: "/me/bookings",
      email: {
        subject: `You're no longer assigned: ${trainerTitle(d)} on ${fmtDate(d.date, { weekday: "long", day: "numeric", month: "long" })}`,
        heading: "You've been taken off a training",
        intro: "You are no longer assigned to the following training. The slot is free again in your calendar.",
        next: ["Nothing is needed from you. Open the attached file to remove the event from your calendar."],
        rows: bookingRows(d, true),
        attachments: [{ filename: "meska-training-cancelled.ics", content: trainingIcs(d, `${siteUrl()}/me/bookings`, true), contentType: "text/calendar; charset=utf-8; method=CANCEL" }],
      },
    });
  }
  if (released.length) {
    await notify(await trainingTeam(b, me), {
      title: `${me.full_name} is reassigning ${b.program_name}`,
      body: `${released.length} ${released.length === 1 ? "day needs" : "days need"} a trainer.`,
      link: `/dashboard/${b.id}`,
      email: {
        subject: `Action needed: choose a new trainer for ${b.program_name} (${released.length} ${released.length === 1 ? "day" : "days"})`,
        heading: "The trainer was taken off this training",
        step: "requested",
        intro: `<b>${esc(me.full_name)}</b> took the trainer off ${released.length === 1 ? "one day" : `${released.length} days`} of this training, so ${released.length === 1 ? "it needs" : "they need"} a new trainer. The previous trainer was told.`,
        rows: [["Program", esc(b.program_name)], ...released.map((d) => [`Day ${d.day_number}`, `${esc(when(d))} · was ${esc(d.trainers?.full_name ?? "")}`] as [string, string])],
        next: ["<b>Training Excellence:</b> open the training and assign the new trainer. They are then emailed to confirm."],
        button: "View the training",
      },
    });
  }
  if (released.length) await settleChangeRequests(b, me);
  refreshTraining();
  if (failure) return { error: released.length ? `${released.length} of ${targets.length} days were released. ${failure}` : failure };
  if (!released.length) return { error: "This training changed in the meantime. Refresh the page and try again." };
  return { ok: "Trainer removed and told. Choose the new trainer above." };
}

// Cancels what is left of a training. Delivered days, and past days the trainer had confirmed, stay on record.
export async function cancelTraining(fd: FormData) {
  after(sendShootingAlerts); // a day with a shooting booked warns the shooting crew at once
  const me = await requireAccess("te.cancel");
  const [b] = await loadBookings([String(fd.get("id"))]);
  if (!b) return { error: "Training not found." };
  const today = todayISO();
  // Earliest first: that day has the strictest reason rule, so a reason too short stops before anything changes.
  const targets = (await trainingDays(b))
    .filter((d) => ACTIVE.includes(d.status) && !d.finished_at && (d.date >= today || d.status !== "confirmed"))
    .sort((x, y) => x.date.localeCompare(y.date));
  if (!targets.length) return { error: "No day of this training can be cancelled." };
  const reason = String(fd.get("reason") ?? "").replace(/\r\n/g, "\n").trim();
  const done: CancelledDay[] = [];
  let failure: string | null = null;
  for (const d of targets) {
    const r = await cancelDay(me, d, reason);
    if ("error" in r) {
      failure = r.error;
      break;
    }
    done.push(r);
  }
  // The team hears once about every day that was cancelled, even if a later day stopped the rest.
  await notifyCancelled(me, done);
  if (done.length) await settleChangeRequests(b, me);
  refreshTraining();
  if (failure) return { error: done.length ? `${done.length} of ${targets.length} days were cancelled. ${failure}` : failure };
  return { ok: "Training cancelled. The trainer and the team were notified, and the reason is in the activity log." };
}

/* ---------- Trainer brief after the training ---------- */

async function ownConfirmedPast(bookingId: string) {
  const me = await requireTrainer();
  const [b] = await loadBookings([bookingId]);
  if (!b || b.trainer_id !== me.trainer_id) return { me, error: "Training not found." } as const;
  if (b.status !== "confirmed") return { me, error: "A brief can only be added to a confirmed training." } as const;
  if (!deliveryOpen(b, Date.now(), await deliveryAnyTime())) return { me, error: "You can mark this day as delivered once the training day has started." } as const;
  return { me, b } as const;
}

export async function createBriefUpload(bookingId: string, fileName: string) {
  const r = await ownConfirmedPast(bookingId);
  if ("error" in r) return { error: r.error };
  const bad = checkFile(fileName);
  if (bad) return { error: bad };
  const safe = safeName(fileName);
  const path = `${bookingId}/brief-${Date.now()}-${safe}`;
  const { data, error } = await db().storage.from("materials").createSignedUploadUrl(path);
  if (error) return { error: error.message };
  return { path, token: data.token };
}

export async function recordBriefFile(bookingId: string, path: string, fileName: string, size: number) {
  const r = await ownConfirmedPast(bookingId);
  if ("error" in r) return { error: r.error };
  if (!path.startsWith(`${bookingId}/brief-`) || path.includes("..")) return { error: "Invalid upload." };
  if (checkFile(path)) return { error: "Invalid upload." };
  const { error } = await db().from("booking_materials").insert({ booking_id: bookingId, file_path: path, file_name: fileName.slice(0, 200), size_bytes: Number.isFinite(size) ? size : null, uploaded_by: r.me.id, kind: "brief" });
  if (error) return { error: friendlyError(error.message) };
  revalidatePath(`/me/bookings/${bookingId}`);
  return { ok: `Attached ${fileName}.` };
}

export async function createAudioUpload(bookingId: string, fileName: string) {
  const r = await ownConfirmedPast(bookingId);
  if ("error" in r) return { error: r.error };
  const bad = checkAudioFile(fileName);
  if (bad) return { error: bad };
  const path = `${bookingId}/audio-${Date.now()}-${safeName(fileName)}`;
  const { data, error } = await db().storage.from("materials").createSignedUploadUrl(path);
  if (error) return { error: error.message };
  return { path, token: data.token };
}

export async function recordAudioFile(bookingId: string, path: string, fileName: string, size: number) {
  const r = await ownConfirmedPast(bookingId);
  if ("error" in r) return { error: r.error };
  return saveAudio(r.me.id, r.b, path, fileName, size, false);
}

async function saveAudio(by: string, b: BookingRow, path: string, fileName: string, size: number, byTeam: boolean) {
  if (!path.startsWith(`${b.id}/audio-`) || path.includes("..") || !isAudioPath(path) || checkAudioFile(path)) return { error: "Invalid upload." };
  const { error } = await db().from("booking_materials").insert({ booking_id: b.id, file_path: path, file_name: fileName.slice(0, 200), size_bytes: Number.isFinite(size) ? size : null, uploaded_by: by, kind: "brief" });
  if (error) return { error: friendlyError(error.message) };
  await audit(by, "audio_uploaded", b.id, { program: title(b), ...(byTeam ? { by_team: true } : {}) });
  revalidatePath(`/me/bookings/${b.id}`);
  revalidatePath(`/bookings/${b.id}`);
  revalidatePath("/dashboard", "layout");
  return { ok: `Added ${fileName}.` };
}

// The team with the audio access (Training Excellence, the Operations Coordinator) adds the session audio to any
// live day, past or upcoming, whoever the trainer is and even after it was delivered (teamAddsAudio).
async function teamAudioDay(bookingId: string) {
  const me = await requireAccess("te.audio");
  const [b] = await loadBookings([bookingId]);
  if (!b) return { me, error: "Training not found." } as const;
  if (!teamAddsAudio(b)) return { me, error: "Audio can't be added to a cancelled or declined training day." } as const;
  return { me, b } as const;
}

export async function createTeamAudioUpload(bookingId: string, fileName: string) {
  const r = await teamAudioDay(bookingId);
  if ("error" in r) return { error: r.error };
  const bad = checkAudioFile(fileName);
  if (bad) return { error: bad };
  const path = `${bookingId}/audio-${Date.now()}-${safeName(fileName)}`;
  const { data, error } = await db().storage.from("materials").createSignedUploadUrl(path);
  if (error) return { error: error.message };
  return { path, token: data.token };
}

export async function recordTeamAudioFile(bookingId: string, path: string, fileName: string, size: number) {
  const r = await teamAudioDay(bookingId);
  if ("error" in r) return { error: r.error };
  return saveAudio(r.me.id, r.b, path, fileName, size, true);
}

// The trainer marks a day as delivered with the delivery report (attendance, topics, engagement, challenges,
// follow-up), optional notes and documents, and the required audio. Sending it again updates the report.
export async function submitBrief(bookingId: string, input: DeliveryInput) {
  const r = await ownConfirmedPast(bookingId);
  if ("error" in r) return { error: r.error };
  const read = readDeliveryReport(input ?? {});
  if ("error" in read) return { error: read.error };
  const { report, brief } = read;
  const { data: attached } = await db().from("booking_materials").select("file_path").eq("booking_id", bookingId).eq("kind", "brief");
  const paths = ((attached ?? []) as { file_path: string }[]).map((m) => m.file_path);
  const audioCount = paths.filter(isAudioPath).length;
  const count = paths.length - audioCount;
  const first = !r.b.finished_at;
  // reopened by an admin: sent before, and now delivered again
  const again = isReopened(r.b);
  // Days delivered before audio was required can still update their report without it.
  const now = new Date().toISOString();
  // Submitting the report and audio is what marks the training day as delivered (finished_at).
  const { data: saved, error } = await db()
    .from("bookings")
    .update({ brief: brief || null, delivery_report: report, brief_submitted_at: now, finished_at: r.b.finished_at ?? now })
    .eq("id", bookingId)
    // only while the day is still this trainer's confirmed training (it may have been cancelled or reassigned meanwhile)
    .eq("status", "confirmed")
    .eq("trainer_id", r.me.trainer_id)
    .select("id");
  if (error) return { error: friendlyError(error.message) };
  if (!saved?.length) return { error: "This training changed while you were writing the report. Refresh the page and try again." };
  await audit(r.me.id, "brief_submitted", bookingId, { program: title(r.b), attended: report.attended, engagement: report.engagement });
  const label = again ? "Report updated and delivered again" : first ? "Training delivered" : "Delivery report updated";
  await notify(await trainingTeam(r.b, r.me), {
    title: `${label}: ${title(r.b)}`,
    body: `${r.me.full_name} · ${report.attended} attended · engagement ${report.engagement}/5`,
    link: `/dashboard/${bookingId}`,
    email: {
      subject: `${label}: ${title(r.b)} by ${r.me.full_name} — ${report.attended} attended, engagement ${report.engagement}/5`,
      heading: first && !again ? "A training day was delivered" : "A delivery report was updated",
      step: "delivered",
      intro: `<b>${esc(r.me.full_name)}</b> ${again ? "updated the delivery report of a reopened training day, which is delivered again" : first ? "marked this training day as delivered and sent the delivery report" : "updated the delivery report"}.`,
      rows: [
        ...bookingRows(r.b),
        ["Attended", String(report.attended)],
        ["Engagement", `${report.engagement}/5 · ${ENGAGEMENT_LABEL[report.engagement]}`],
        ["Topics covered", esc(report.topics).replace(/\n/g, "<br>")],
        ...(report.challenges ? [["Challenges", esc(report.challenges).replace(/\n/g, "<br>")] as [string, string]] : []),
        ...(report.follow_up ? [["Follow-up", esc(report.follow_up).replace(/\n/g, "<br>")] as [string, string]] : []),
        ...(count ? [["Documents", `${count} file${count > 1 ? "s" : ""}`] as [string, string]] : []),
        ...(audioCount ? [["Audio", `${audioCount} file${audioCount > 1 ? "s" : ""}`] as [string, string]] : []),
      ],
      content: brief || undefined,
      contentLabel: "Trainer's notes",
      next: [`Read the delivery report${audioCount ? " and listen to the audio" : " (no audio was added)"}. Participant feedback is summarised for the trainer once the form closes.`],
      button: "Read the report",
    },
  });
  // A delivered training has nothing left to change, so a waiting change request is closed.
  if (first) await settleChangeRequests(r.b, null);
  revalidatePath(`/me/bookings/${bookingId}`);
  revalidatePath("/me", "layout");
  revalidatePath(`/bookings/${bookingId}`);
  revalidatePath("/dashboard", "layout");
  return { ok: first ? `Marked as delivered. Thank you, your report${audioCount ? " and audio were" : " was"} sent to the team.` : "Report updated and the team was notified." };
}

/* ---------- Reopen a delivered day (company admins) ---------- */

// Puts delivered days back to "not delivered" so their trainer can edit the report and send it again. The report,
// its files and the participants' feedback stay. `day` is one day's id, or "all" for every delivered day.
export async function reopenTraining(fd: FormData) {
  const me = await requireRole("admin");
  if (me.real_role !== "admin") return { error: "Only company admins can reopen trainings." };
  const read = readReopenReason(fd.get("reason"));
  if ("error" in read) return { error: read.error };
  const { reason } = read;
  const [b] = await loadBookings([String(fd.get("id") ?? "")]);
  if (!b) return { error: "Training not found." };
  const which = String(fd.get("day") ?? "");
  const targets = (await trainingDays(b)).filter((d) => canReopen(d) && (which === "all" || d.id === which));
  if (!targets.length) return { error: "There is no delivered day to reopen. Refresh the page and try again." };
  const done: BookingRow[] = [];
  let failure: string | null = null;
  for (const d of targets) {
    const { data, error } = await db()
      .from("bookings")
      // the trainer is reminded again if they don't send the report
      .update({ finished_at: null, delivery_reminder_sent_at: null })
      .eq("id", d.id)
      .eq("status", "confirmed")
      .eq("trainer_id", d.trainer_id!)
      .eq("finished_at", d.finished_at!)
      .select("id");
    if (error) {
      failure = friendlyError(error.message);
      break;
    }
    if (data?.length) done.push({ ...d, finished_at: null });
  }
  for (const d of done) {
    await audit(me.id, "training_reopened", d.id, { program: title(d), trainer: d.trainers?.full_name, reason, delivered_at: targets.find((t) => t.id === d.id)?.finished_at });
    await notify([await trainerRecipient(d)], {
      title: `Please update your report: ${trainerTitle(d)}`,
      body: reason,
      link: `/me/bookings/${d.id}`,
      email: {
        subject: `Action needed: update your report for ${trainerTitle(d)} (${fmtDate(d.date, { day: "numeric", month: "long" })})`,
        heading: "Your training was reopened",
        step: stepFor(d),
        intro: "This training was reopened so you can edit your delivery report. What you sent before is still there.",
        rows: bookingRows(d, true),
        content: reason,
        contentLabel: "What to change",
        next: ["Open the training and press <b>Edit report and mark as delivered</b> at the top of the page.", "Change what is needed and send it. The training is then delivered again."],
        button: "Edit the report",
      },
    });
  }
  if (done.length) {
    await notify(await trainingTeam(b, me), {
      title: `${me.full_name} reopened ${b.program_name}`,
      body: `${done.map((d) => `Day ${d.day_number}`).join(", ")} · ${reason}`,
      link: `/dashboard/${b.id}`,
      email: {
        subject: `Training reopened: ${b.program_name} (${done.map((d) => `Day ${d.day_number}`).join(", ")})`,
        heading: "A delivered training was reopened",
        step: stepFor(done[0]),
        intro: `<b>${esc(me.full_name)}</b> reopened ${done.length === 1 ? "a delivered day" : `${done.length} delivered days`} so the trainer can edit the delivery report. The trainer was told.`,
        rows: [["Program", esc(b.program_name)], ...done.map((d) => [`Day ${d.day_number}`, `${esc(when(d))} · ${esc(d.trainers?.full_name ?? "")}`] as [string, string])],
        content: reason,
        contentLabel: "What to change",
        next: ["Nothing is needed from you. You're told when the trainer sends the report again."],
        button: "View the training",
      },
    });
  }
  refreshTraining();
  revalidatePath("/me", "layout");
  if (failure) return { error: done.length ? `${done.length} of ${targets.length} days were reopened. ${failure}` : failure };
  if (!done.length) return { error: "This training changed in the meantime. Refresh the page and try again." };
  return { ok: `Reopened ${done.length === 1 ? `Day ${done[0].day_number}` : `${done.length} days`}. The trainer was asked to update the report.` };
}

/* ---------- Delete a whole training (company admins) ---------- */

// Removes a training for good: its deal, every day, and everything hanging off them (participants, content,
// materials, briefs, feedback, locks, notifications, stored files). Compensation lines and the activity log keep
// their rows, unlinked. Nobody is emailed. The admin types DELETE to confirm.
export async function deleteTraining(fd: FormData) {
  after(sendShootingAlerts); // a day with a shooting booked warns the shooting crew at once
  const me = await requireRole("admin");
  if (me.real_role !== "admin") return { error: "Only company admins can delete trainings." };
  if (String(fd.get("confirm") ?? "").trim().toUpperCase() !== "DELETE") return { error: "Type DELETE to confirm." };
  const [b] = await loadBookings([String(fd.get("id") ?? "")]);
  if (!b) return { error: "Training not found." };
  const days = await trainingDays(b);
  const ids = days.map((d) => d.id);
  const dealId = b.deal_id;

  // Files first, while the rows that point at them still exist.
  const [{ data: mats }, { data: contentFiles }, { data: deal }] = await Promise.all([
    db().from("booking_materials").select("file_path").in("booking_id", ids),
    dealId ? db().from("deal_content").select("file_path").eq("deal_id", dealId) : Promise.resolve({ data: [] }),
    dealId ? db().from("deals").select("company_name, proposal_path").eq("id", dealId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const materialPaths = [...((mats ?? []) as { file_path: string }[]), ...((contentFiles ?? []) as { file_path: string }[])].map((m) => m.file_path);
  const proposal = (deal as { company_name: string | null; proposal_path: string } | null)?.proposal_path;

  const steps = [
    db().from("feedback_responses").delete().in("booking_id", ids),
    db().from("booking_materials").delete().in("booking_id", ids),
    db().from("booking_locks").delete().in("booking_id", ids),
    db().from("compensation_lines").update({ booking_id: null }).in("booking_id", ids),
    db().from("audit_log").update({ booking_id: null }).in("booking_id", ids),
  ];
  for (const s of steps) {
    const { error } = await s;
    if (error) return { error: friendlyError(error.message) };
  }
  const { error: dayErr } = await db().from("bookings").delete().in("id", ids);
  if (dayErr) return { error: friendlyError(dayErr.message) };
  if (dealId) {
    await db().from("deal_content").delete().eq("deal_id", dealId);
    await db().from("deal_participants").delete().eq("deal_id", dealId);
    const { error } = await db().from("deals").delete().eq("id", dealId);
    if (error) return { error: friendlyError(error.message) };
  }
  // Bell items that would now open a missing page.
  const links = [...ids.flatMap((id) => [`/bookings/${id}`, `/dashboard/${id}`, `/me/bookings/${id}`]), ...(dealId ? [`/content/${dealId}`] : [])];
  await db().from("notifications").delete().in("link", links);
  if (materialPaths.length) await db().storage.from("materials").remove(materialPaths);
  if (proposal) await db().storage.from("proposals").remove([proposal]);

  await audit(me.id, "training_deleted", null, { program: b.program_name, company: (deal as { company_name: string | null } | null)?.company_name ?? null, deal: dealId, days: ids.length });
  refreshTraining();
  revalidatePath("/content", "layout");
  revalidatePath("/calendar");
  redirect("/dashboard?deleted=1");
}

/* ---------- Feedback added by Growth or Training Excellence ---------- */

// Optional feedback on a training, written by hand (e.g. what the client told Growth on a call). Growth,
// Training Excellence and admins read it; the trainer and the content team never do, and scores don't use it.
export async function addTeamFeedback(fd: FormData) {
  const me = await requireRole("admin", "approver", "growth");
  if (!seesTeamFeedback(me.role)) return { error: "Training not found." };
  const [b] = await loadBookings([String(fd.get("id"))]);
  // Growth only on the deals it can open (its own, or its team members' for a team leader).
  if (!b || (me.role === "approver" && !can(me, "te.dashboard")) || !(await seesDealOf(me, b.created_by))) return { error: "Training not found." };
  const f = readTeamFeedback({ source: fd.get("source"), rating: fd.get("rating"), body: fd.get("body") });
  if ("error" in f) return f;
  const { error } = await db().from("training_feedback").insert({ booking_id: b.id, author_id: me.id, team: me.role, source: f.source, rating: f.rating, body: f.body });
  if (error) return { error: friendlyError(error.message) };
  await audit(me.id, "team_feedback_added", b.id, { program: title(b), source: f.source, rating: f.rating });
  const team = FEEDBACK_TEAM_LABEL[me.role];
  const to = [...(await usersWithRoles("admin", "approver")), await userById(b.created_by)].filter((u) => u && u.id !== me.id);
  await notify(to, {
    title: `${team} feedback added: ${b.program_name}`,
    body: `${me.full_name} · ${FEEDBACK_SOURCE_LABEL[f.source]}${f.rating ? ` · ${f.rating}/5` : ""}`,
    link: `/bookings/${b.id}`,
    email: {
      subject: `New ${team} feedback on ${b.program_name}${f.rating ? ` — ${f.rating}/5 (${RATING_LABEL[f.rating]})` : ""}`,
      heading: `${team} added feedback on a training`,
      step: stepFor(b),
      intro: `<b>${esc(me.full_name)}</b> (${esc(team)}) added feedback on <b>${esc(b.program_name)}</b>. It is only visible to Growth, Training Excellence and admins, not to the trainer.`,
      rows: [
        ["Program", esc(b.program_name)],
        ["Trainer", esc(b.trainers?.full_name ?? "Not assigned")],
        ["Feedback", esc(FEEDBACK_SOURCE_LABEL[f.source])],
        ...(f.rating ? [["Rating", `${f.rating}/5 · ${RATING_LABEL[f.rating]}`] as [string, string]] : []),
      ],
      content: f.body,
      contentLabel: "Feedback",
      next: ["Nothing is required. Open the training to read every feedback note or add your own."],
      button: "View the training",
    },
  });
  revalidatePath(`/bookings/${b.id}`);
  revalidatePath(`/dashboard/${b.id}`);
  return { ok: "Feedback added. The team was notified." };
}

export async function deleteTeamFeedback(fd: FormData) {
  const me = await requireRole("admin", "approver", "growth");
  const id = String(fd.get("id"));
  if (!isUuid(id)) return { error: "Feedback not found." };
  const { data } = await db().from("training_feedback").select("id, booking_id, author_id").eq("id", id).maybeSingle();
  const row = data as { id: string; booking_id: string; author_id: string | null } | null;
  if (!row || !mayDeleteFeedback(me, row.author_id)) return { error: "Feedback not found." };
  const { error } = await db().from("training_feedback").delete().eq("id", id);
  if (error) return { error: friendlyError(error.message) };
  await audit(me.id, "team_feedback_deleted", row.booking_id, {});
  revalidatePath(`/bookings/${row.booking_id}`);
  revalidatePath(`/dashboard/${row.booking_id}`);
  return { ok: "Feedback removed." };
}
