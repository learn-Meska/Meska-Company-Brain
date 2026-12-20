// Training Excellence assigns, reassigns or cancels a training; Growth edits a day and asks for changes without
// ever picking the trainer; and a trainer marks a day as delivered with a brief and audio.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./support/fake-db";

const DEAL = "55555555-5555-4555-8555-555555555555";
const TRAINER = "33333333-3333-4333-8333-333333333333";
const DONE_DAY = "66666666-6666-4666-8666-666666666661";
const NEXT_DAY = "66666666-6666-4666-8666-666666666662";
const LAST_DAY = "66666666-6666-4666-8666-666666666663";
const FUTURE = "2099-01-10";
const PAST = "2001-01-10";

const h = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import("./support/fake-db").createFakeDb>,
  me: { id: "manager-1", role: "approver", full_name: "Mahmoud", trainer_id: null as string | null },
  notified: [] as { to: string[]; title: string }[],
  audits: [] as string[],
  // the trainers the availability search finds free
  free: [] as { id: string; full_name?: string }[],
  // the trainers not booked, whether or not they marked the slot (defaults to the free ones)
  open: null as { id: string; full_name?: string }[] | null,
}));

vi.mock("@/lib/supabase", () => ({ db: () => h.fake.client, authClient: async () => ({}) }));
vi.mock("@/lib/auth", async () => {
  // The test user acts as the admin of their portal, so they hold every access of it.
  const { hasAnyAccess } = await import("../src/lib/team-access");
  const asLead = () => ({ ...h.me, real_role: h.me.role, team_admin_of: [h.me.role] });
  return {
  requireRole: async (...roles: string[]) => {
    if (!roles.includes(h.me.role)) throw new Error("NEXT_REDIRECT /");
    return h.me;
  },
  requireAccess: async (...keys: string[]) => {
    if (!hasAnyAccess(asLead(), ...keys)) throw new Error("NEXT_REDIRECT /");
    return h.me;
  },
  can: (_u: unknown, key: string) => hasAnyAccess(asLead(), key),
  requireUser: async () => h.me,
  requireTrainer: async () => h.me,
};
});
vi.mock("@/lib/search", () => ({ searchTrainers: async (q: { anyAvailability?: boolean }) => ({ matches: q.anyAvailability && h.open ? h.open : h.free, slots: [], unavailableCount: 0, freeIds: h.free.map((t) => t.id) }) }));
vi.mock("@/lib/scoring", () => ({ getSetting: async (_k: string, fallback: unknown) => fallback }));
// shooting alerts are sent after the response; nothing to send in these flows
vi.mock("@/lib/shooting-alerts", () => ({ sendShootingAlerts: async () => 0 }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/notify", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/notify")>();
  return {
    ...real,
    audit: async (_by: string, action: string) => void h.audits.push(action),
    notify: async (to: ({ email: string | null } | null)[], n: { title: string }) => void h.notified.push({ to: to.map((r) => r?.email ?? "?"), title: n.title }),
    usersWithRoles: async (...roles: string[]) => [
      { id: "admin-1", email: "admin@meska.ai", full_name: "Admin" },
      ...(roles.includes("content") ? [{ id: "content-1", email: "content@meska.ai", full_name: "Content Person" }] : []),
    ],
    userById: async (id: string | null) => (id === "growth-1" ? { id, email: "growth@meska.ai", full_name: "Growth Person" } : null),
    // the requester, while still on the team
    staffById: async (id: string | null) => (id === "growth-1" ? { id, email: "growth@meska.ai", full_name: "Growth Person" } : null),
    userWithRole: async () => null,
    trainerRecipient: async () => ({ id: "", email: "trainer@example.com", full_name: "Trainer One" }),
  };
});

const { assignTrainer, cancelBooking, cancelTraining, createAudioUpload, createTeamAudioUpload, recordTeamAudioFile, deleteTraining, editAvailability, editBooking, editTrainerOptions, reassignTraining, recordAudioFile, recordBriefFile, reopenTraining, respondBooking, respondBookings, setSupport, submitBrief } = await import("@/app/(app)/bookings/actions");
const { requestChange, resolveChangeRequest, withdrawChangeRequest } = await import("@/app/(app)/bookings/change-actions");
const { saveParticipants } = await import("@/app/(app)/bookings/deal-actions");

const day = (id: string, n: number, over: Record<string, unknown> = {}) => ({
  id,
  deal_id: DEAL,
  batch_id: "77777777-7777-4777-8777-777777777777",
  program_name: "AI in HR",
  day_number: n,
  date: FUTURE,
  start_time: "10:00:00",
  end_time: "15:00:00",
  location: "Cairo",
  status: "confirmed",
  trainer_id: TRAINER,
  finished_at: null,
  created_by: "growth-1",
  content: "",
  ...over,
});
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const row = (id: string) => h.fake.tables.bookings.find((b) => b.id === id)!;
const LONG_REASON = "The client postponed the whole program. ".repeat(5);

beforeEach(() => {
  h.fake = createFakeDb({ trainers: [{ id: TRAINER, full_name: "Trainer One", email: "trainer@example.com" }] });
  h.fake.tables.bookings = [
    day(DONE_DAY, 1, { date: PAST, finished_at: "2001-01-10T18:00:00Z" }),
    day(NEXT_DAY, 2, { status: "awaiting_trainer" }),
    day(LAST_DAY, 3),
  ];
  h.fake.tables.booking_materials = [];
  h.me = { id: "manager-1", role: "approver", full_name: "Mahmoud", trainer_id: null };
  h.notified = [];
  h.audits = [];
  h.free = [];
  h.open = null;
});

const asGrowth = (id = "growth-1") => void (h.me = { id, role: "growth", full_name: "Growth Person", trainer_id: null });
const asManager = () => void (h.me = { id: "manager-1", role: "approver", full_name: "Mahmoud", trainer_id: null });

describe("assigning a trainer to Growth's request", () => {
  beforeEach(() => {
    h.fake.tables.bookings = [day(NEXT_DAY, 1, { status: "needs_trainer", trainer_id: null })];
  });
  it("emails the trainer and tells the team, including the Growth requester", async () => {
    expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId: TRAINER }])).toEqual({ ok: expect.stringMatching(/^Assigned/) });
    expect(row(NEXT_DAY)).toMatchObject({ status: "awaiting_trainer", trainer_id: TRAINER, approver_id: "manager-1" });
    expect(h.notified).toEqual([
      { to: ["trainer@example.com"], title: "New training assigned: AI in HR — Day 1" },
      { to: ["admin@meska.ai", "content@meska.ai", "growth@meska.ai"], title: "Mahmoud assigned Trainer One to AI in HR" },
    ]);
    expect(h.audits).toEqual(["trainer_assigned"]);
  });
  it("only Training Excellence and admins assign; Growth never does", async () => {
    for (const role of ["growth", "content", "trainer"]) {
      h.me = { ...h.me, role };
      await expect(assignTrainer([{ bookingId: NEXT_DAY, trainerId: TRAINER }])).rejects.toThrow(/REDIRECT/);
    }
    expect(row(NEXT_DAY)).toMatchObject({ status: "needs_trainer", trainer_id: null });
  });
});

describe("shadowers", () => {
  const SHADOW = "33333333-3333-4333-8333-333333333335";
  const SENIOR = "33333333-3333-4333-8333-333333333336";
  const OFF = "33333333-3333-4333-8333-333333333337";
  const addShadow = (id: string, who: string) => setSupport(form({ id, role: "shadower", op: "add", trainer: who }));
  const removeShadow = (id: string, who: string) => setSupport(form({ id, role: "shadower", op: "remove", trainer: who }));
  beforeEach(() => {
    h.fake.tables.trainers.push(
      { id: SHADOW, full_name: "Shadow One", email: "shadow@example.com", user_id: null, active: true, phase: "shadowing" },
      { id: SENIOR, full_name: "Senior", email: "senior@example.com", user_id: null, active: true, phase: "upskilling" },
      { id: OFF, full_name: "Gone", email: "gone@example.com", user_id: null, active: false, phase: "active" },
    );
    h.fake.tables.booking_locks = [];
    for (const d of h.fake.tables.bookings) d.slots = ["morning"];
  });
  const needs = () => Object.assign(row(NEXT_DAY) as object, { status: "needs_trainer", trainer_id: null });

  it("is optional: assigning without one leaves the day without shadowers", async () => {
    needs();
    expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId: TRAINER, shadowerIds: [] }])).toEqual({ ok: expect.stringMatching(/^Assigned/) });
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: TRAINER, shadower_ids: [] });
  });
  it("several are saved with the trainer, whatever their phase, and each is emailed", async () => {
    needs();
    expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId: TRAINER, shadowerIds: [SHADOW, SENIOR, SHADOW] }])).toEqual({ ok: expect.stringMatching(/^Assigned/) });
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: TRAINER, shadower_ids: [SHADOW, SENIOR] });
    expect(h.notified).toContainEqual({ to: ["shadow@example.com"], title: "You're shadowing: AI in HR — Day 2" });
    expect(h.notified).toContainEqual({ to: ["senior@example.com"], title: "You're shadowing: AI in HR — Day 2" });
    expect(h.audits.filter((a) => a === "shadower_assigned")).toHaveLength(2);
  });
  it("refuses an inactive trainer or the trainer, and saves nothing", async () => {
    needs();
    for (const [trainerId, shadowerIds, why] of [[TRAINER, [SHADOW, OFF], /can't be the shadower/], [SHADOW, [SHADOW], /two roles/]] as const)
      expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId, shadowerIds: [...shadowerIds] }])).toEqual({ error: expect.stringMatching(why) });
    expect(row(NEXT_DAY)).toMatchObject({ status: "needs_trainer", trainer_id: null });
    expect(h.notified).toEqual([]);
  });
  it("takes a shadower who is already on another training at the same time", async () => {
    needs();
    h.fake.tables.booking_locks = [{ trainer_id: SHADOW, date: FUTURE, slot: "morning", booking_id: "other" }];
    expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId: TRAINER, shadowerIds: [SENIOR, SHADOW] }])).toEqual({ ok: expect.stringMatching(/^Assigned/) });
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: TRAINER, shadower_ids: [SENIOR, SHADOW] });
  });
  it("can be added one by one and removed one by one, and each is told", async () => {
    expect(await addShadow(LAST_DAY, SHADOW)).toEqual({ ok: expect.stringMatching(/Shadow One will shadow/) });
    expect(await addShadow(LAST_DAY, SENIOR)).toEqual({ ok: expect.stringMatching(/Senior will shadow/) });
    expect(await addShadow(LAST_DAY, SENIOR)).toEqual({ ok: "Nothing changed." });
    expect(row(LAST_DAY)).toMatchObject({ shadower_ids: [SHADOW, SENIOR] });
    expect(await removeShadow(LAST_DAY, SHADOW)).toEqual({ ok: expect.stringMatching(/Shadow One was removed/) });
    expect(row(LAST_DAY)).toMatchObject({ shadower_ids: [SENIOR] });
    expect(h.notified.map((n) => n.title)).toEqual(["You're shadowing: AI in HR — Day 3", "You're shadowing: AI in HR — Day 3", "You're no longer shadowing: AI in HR — Day 3"]);
    expect(await addShadow(LAST_DAY, OFF)).toEqual({ error: expect.stringMatching(/can't be the shadower/) });
  });
  it("a day that already happened can still get its co-facilitator and shadowers on record, without emails", async () => {
    expect(await addShadow(DONE_DAY, SHADOW)).toEqual({ ok: expect.stringMatching(/recorded as shadower.*Nobody was emailed/) });
    expect(await setSupport(form({ id: DONE_DAY, role: "cofacilitator", trainer: SENIOR }))).toEqual({ ok: expect.stringMatching(/recorded as co-facilitator/) });
    expect(row(DONE_DAY)).toMatchObject({ shadower_ids: [SHADOW], cofacilitator_id: SENIOR });
    expect(await removeShadow(DONE_DAY, SHADOW)).toEqual({ ok: expect.stringMatching(/removed from the record/) });
    expect(h.notified).toEqual([]);
    Object.assign(row(DONE_DAY) as object, { status: "cancelled" });
    expect(await addShadow(DONE_DAY, SHADOW)).toEqual({ error: expect.stringMatching(/cancelled day/) });
  });
  it("only Training Excellence and admins choose", async () => {
    for (const role of ["growth", "content", "trainer"]) {
      h.me = { ...h.me, role };
      await expect(addShadow(LAST_DAY, SHADOW)).rejects.toThrow(/REDIRECT/);
    }
  });
  it("shadowers stay on a day that moves, even one booked at the new time, and are told", async () => {
    Object.assign(row(LAST_DAY) as object, { shadower_ids: [SHADOW, SENIOR] });
    h.fake.tables.booking_locks = [{ trainer_id: SHADOW, date: "2099-03-01", slot: "morning", booking_id: "other" }];
    h.free = [{ id: TRAINER }];
    expect(await editBooking(form({ id: LAST_DAY, date: "2099-03-01", start: "10:00", end: "15:00", location: "Cairo" }))).toEqual({ ok: expect.stringMatching(/^Saved/) });
    expect(row(LAST_DAY)).toMatchObject({ shadower_ids: [SHADOW, SENIOR], trainer_id: TRAINER });
    expect(h.notified).toContainEqual({ to: ["shadow@example.com"], title: "Updated, you're shadowing: AI in HR — Day 3" });
    expect(h.notified).toContainEqual({ to: ["senior@example.com"], title: "Updated, you're shadowing: AI in HR — Day 3" });
  });
  it("an Active trainer can be co-facilitator or shadower, but not both on one day", async () => {
    Object.assign(h.fake.tables.trainers.find((x) => x.id === SENIOR)!, { phase: "active" });
    needs();
    expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId: TRAINER, cofacilitatorId: SENIOR, shadowerIds: [SHADOW, SENIOR] }])).toEqual({ error: expect.stringMatching(/two roles/) });
    expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId: TRAINER, cofacilitatorId: SENIOR, shadowerIds: [SHADOW] }])).toEqual({ ok: expect.stringMatching(/^Assigned/) });
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: TRAINER, cofacilitator_id: SENIOR, shadower_ids: [SHADOW] });
    expect(h.notified).toContainEqual({ to: ["senior@example.com"], title: "You're co-facilitating: AI in HR — Day 2" });
    expect(await addShadow(NEXT_DAY, SENIOR)).toEqual({ error: expect.stringMatching(/two roles/) });
    expect(await addShadow(LAST_DAY, SENIOR)).toEqual({ ok: expect.stringMatching(/will shadow/) });
  });
  it("any active trainer can co-facilitate, whatever their phase, and is told when removed", async () => {
    const pick = (trainer: string) => setSupport(form({ id: LAST_DAY, role: "cofacilitator", trainer }));
    Object.assign(h.fake.tables.trainers.find((x) => x.id === SENIOR)!, { active: false });
    expect(await pick(SENIOR)).toEqual({ error: expect.stringMatching(/can't be the co-facilitator/) });
    expect(await pick(SHADOW)).toEqual({ ok: expect.stringMatching(/will co-facilitate/) });
    expect(await pick("")).toEqual({ ok: expect.stringMatching(/removed/) });
    expect(h.notified.map((n) => n.title)).toEqual(["You're co-facilitating: AI in HR — Day 3", "You're no longer co-facilitating: AI in HR — Day 3"]);
    expect(await setSupport(form({ id: LAST_DAY, role: "boss", trainer: SENIOR }))).toEqual({ error: expect.any(String) });
    expect(await setSupport(form({ id: LAST_DAY, role: "cofacilitator", op: "add", trainer: SENIOR }))).toEqual({ error: expect.any(String) });
  });
  it("every shadower is told when the day is cancelled", async () => {
    Object.assign(row(LAST_DAY) as object, { shadower_ids: [SHADOW, SENIOR] });
    expect(await cancelBooking(form({ id: LAST_DAY, reason: LONG_REASON }))).toMatchObject({ ok: expect.any(String) });
    expect(h.notified).toContainEqual({ to: ["shadow@example.com"], title: "Cancelled: AI in HR — Day 3, which you were shadowing" });
    expect(h.notified).toContainEqual({ to: ["senior@example.com"], title: "Cancelled: AI in HR — Day 3, which you were shadowing" });
  });
});

describe("Training Excellence assigns trainers who haven't added their availability", () => {
  const OTHER = "33333333-3333-4333-8333-333333333334";
  const fields = (over: Record<string, string>) => form({ id: LAST_DAY, date: FUTURE, start: "10:00", end: "15:00", location: "Cairo", ...over });
  it("switches a day to a trainer who isn't booked, marked available or not", async () => {
    h.open = [{ id: OTHER, full_name: "Trainer Two" }];
    expect(await editBooking(fields({ trainer_id: OTHER }))).toEqual({ ok: expect.stringMatching(/^Saved/) });
    expect(row(LAST_DAY)).toMatchObject({ trainer_id: OTHER, status: "awaiting_trainer" });
  });
  it("still refuses a trainer who is already booked", async () => {
    h.open = [];
    expect(await editBooking(fields({ trainer_id: OTHER }))).toEqual({ error: expect.stringMatching(/already booked/) });
  });
  it("keeps the trainer when Growth changes only the hours inside the slot they hold", async () => {
    h.me = { id: "growth-1", role: "growth", full_name: "Growth Person", trainer_id: null };
    expect(await editBooking(form({ id: NEXT_DAY, date: FUTURE, start: "11:00", end: "15:00", location: "Cairo" }))).toEqual({ ok: expect.stringMatching(/^Saved/) });
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: TRAINER });
  });
  it("refuses a trainer whose profile isn't active", async () => {
    h.fake.tables.trainers.push({ id: OTHER, full_name: "Gone", active: false });
    Object.assign(row(NEXT_DAY) as object, { status: "needs_trainer", trainer_id: null });
    expect(await assignTrainer([{ bookingId: NEXT_DAY, trainerId: OTHER }])).toEqual({ error: expect.stringMatching(/isn't active/) });
  });
});

describe("Growth edits a day without picking the trainer", () => {
  const NEW_DATE = "2099-01-11";
  const fields = (over: Record<string, string> = {}) => form({ id: NEXT_DAY, program_name: "AI in HR", day_number: "1", date: FUTURE, start: "10:00", end: "15:00", location: "Cairo", content: "", ...over });
  beforeEach(() => {
    asGrowth();
    h.fake.tables.bookings = [day(NEXT_DAY, 1, { status: "awaiting_trainer" })];
  });
  it("can't choose or remove the trainer, even by calling the action directly", async () => {
    for (const pick of ["44444444-4444-4444-8444-444444444444", "none"]) {
      expect(await editBooking(fields({ trainer_id: pick }))).toEqual({ error: expect.stringMatching(/Training Excellence assigns the trainer/) });
    }
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: TRAINER, status: "awaiting_trainer" });
    await expect(editTrainerOptions(NEXT_DAY, { date: NEW_DATE, start: "10:00", end: "15:00" })).rejects.toThrow(/REDIRECT/);
  });
  it("only learns yes or no about the new date and time", async () => {
    h.free = [{ id: TRAINER, full_name: "Trainer One" }];
    const r = await editAvailability(NEXT_DAY, { date: NEW_DATE, start: "10:00", end: "15:00" });
    expect(r).toEqual({ trainerFree: true, otherFree: false });
    expect(JSON.stringify(r)).not.toMatch(/Trainer One|3333/);
    h.free = [{ id: "someone-else" }];
    expect(await editAvailability(NEXT_DAY, { date: NEW_DATE, start: "10:00", end: "15:00" })).toEqual({ trainerFree: false, otherFree: true });
  });
  it("keeps the trainer when they are free at the new date", async () => {
    h.free = [{ id: TRAINER }];
    expect(await editBooking(fields({ date: NEW_DATE }))).toEqual({ ok: expect.stringMatching(/^Saved/) });
    expect(row(NEXT_DAY)).toMatchObject({ date: NEW_DATE, trainer_id: TRAINER, status: "awaiting_trainer" });
  });
  it("moving Day 1 after Day 2 renumbers the days by date and tells Training Excellence which day changed", async () => {
    h.free = [{ id: TRAINER }];
    h.fake.tables.bookings = [day(NEXT_DAY, 1, { status: "awaiting_trainer" }), day(LAST_DAY, 2, { date: NEW_DATE, status: "awaiting_trainer" })];
    expect(await editBooking(fields({ date: "2099-01-12" }))).toEqual({ ok: expect.stringMatching(/^Saved/) });
    expect(row(NEXT_DAY)).toMatchObject({ date: "2099-01-12", day_number: 2 });
    expect(row(LAST_DAY)).toMatchObject({ date: NEW_DATE, day_number: 1 });
    const team = h.notified.find((n) => n.title.startsWith("Growth changed"));
    expect(team?.title).toBe("Growth changed date: AI in HR — Day 2 (Mon 12 Jan)");
  });
  it("a typed day number or program name is ignored: the day keeps its place and the training its name", async () => {
    h.free = [{ id: TRAINER }];
    expect(await editBooking(fields({ day_number: "2", program_name: "Something else", location: "Giza" }))).toEqual({ ok: expect.stringMatching(/^Saved/) });
    expect(row(NEXT_DAY)).toMatchObject({ day_number: 1, program_name: "AI in HR", location: "Giza" });
  });
  it("sends the day back to Training Excellence when the trainer isn't free at the new date", async () => {
    expect(await editBooking(fields({ date: NEW_DATE }))).toEqual({ ok: expect.stringMatching(/went back to Training Excellence/) });
    expect(row(NEXT_DAY)).toMatchObject({ date: NEW_DATE, trainer_id: null, status: "needs_trainer", approver_id: null });
    expect(h.notified.map((n) => n.title)).toEqual(["You are no longer assigned: AI in HR — Day 1", "Trainer needed — Growth changed date: AI in HR — Day 1 (Sun 11 Jan)"]);
    expect(h.audits).toEqual(["booking_edited", "trainer_removed"]);
  });
});

describe("change requests", () => {
  const REASON = "The client asked for a trainer with banking experience.";
  const NOTE = "The client approved this trainer in writing last week.";
  const requests = () => h.fake.tables.training_change_requests ?? [];
  const ask = (kind = "trainer", id = LAST_DAY) => requestChange(form({ id, kind, reason: REASON }));

  it("Growth asks for a different trainer with a reason; Training Excellence is told, the trainer is not", async () => {
    asGrowth();
    expect(await requestChange(form({ id: LAST_DAY, kind: "trainer", reason: "no" }))).toEqual({ error: expect.stringMatching(/reason/) });
    expect(await ask()).toEqual({ ok: expect.stringMatching(/Request sent/) });
    expect(requests()).toMatchObject([{ booking_id: LAST_DAY, kind: "trainer", reason: REASON, requested_by: "growth-1", status: "open" }]);
    expect(h.notified).toEqual([{ to: ["admin@meska.ai"], title: "Growth Person asked for a different trainer: AI in HR" }]);
    expect(h.audits).toEqual(["change_requested"]);
    // one request is open per training at a time, whichever day it is raised from
    expect(await ask("date", NEXT_DAY)).toEqual({ error: expect.stringMatching(/already waiting/) });
    expect(requests()).toHaveLength(1);
  });
  it("a confirmed day: Growth asks to move that day, and Training Excellence is told which day", async () => {
    asGrowth();
    expect(await ask("date", LAST_DAY)).toEqual({ ok: expect.stringMatching(/Request sent/) });
    expect(requests()).toMatchObject([{ booking_id: LAST_DAY, kind: "date" }]);
    expect(h.notified).toEqual([{ to: ["admin@meska.ai"], title: "Growth Person asked for a different date or time for Day 3 (Sat 10 Jan): AI in HR" }]);
  });
  it("only on a training that Growth login can open, and never a trainer or the content team", async () => {
    asGrowth("growth-2");
    expect(await ask()).toEqual({ error: "Training not found." });
    for (const role of ["trainer", "content", "approver"]) {
      h.me = { ...h.me, role };
      await expect(ask()).rejects.toThrow(/REDIRECT/);
    }
    expect(requests()).toEqual([]);
  });
  it("a different trainer can't be asked for when no upcoming day has one", async () => {
    asGrowth();
    h.fake.tables.bookings = [day(NEXT_DAY, 1, { status: "needs_trainer", trainer_id: null })];
    expect(await ask("trainer", NEXT_DAY)).toEqual({ error: expect.stringMatching(/has a trainer to change/) });
    expect(await ask("cancel", NEXT_DAY)).toEqual({ ok: expect.stringMatching(/Request sent/) });
  });
  it("Training Excellence keeps the trainer with a note, and Growth is told", async () => {
    asGrowth();
    await ask();
    asManager();
    h.notified = [];
    const id = String(requests()[0].id);
    expect(await resolveChangeRequest(form({ id, outcome: "declined", note: "" }))).toEqual({ error: expect.stringMatching(/short note/) });
    expect(await resolveChangeRequest(form({ id, outcome: "declined", note: NOTE }))).toEqual({ ok: expect.stringMatching(/^Declined/) });
    expect(requests()[0]).toMatchObject({ status: "declined", resolution_note: NOTE, resolved_by: "manager-1" });
    expect(h.notified).toEqual([{ to: ["growth@meska.ai"], title: "Declined: your request for a different trainer — AI in HR" }]);
    // a request is answered once
    expect(await resolveChangeRequest(form({ id, outcome: "done", note: "" }))).toEqual({ error: expect.stringMatching(/already answered/) });
    // and Growth can then send a new one
    asGrowth();
    expect(await ask()).toEqual({ ok: expect.stringMatching(/Request sent/) });
  });
  it("reassigning the trainer closes the request on its own and tells Growth", async () => {
    asGrowth();
    await ask();
    asManager();
    h.notified = [];
    await reassignTraining(form({ id: NEXT_DAY }));
    expect(requests()[0]).toMatchObject({ status: "done", resolved_by: "manager-1" });
    expect(h.notified.at(-1)).toEqual({ to: ["growth@meska.ai"], title: "Your change request was closed: AI in HR" });
  });
  it("a trainer who declines closes a request about them", async () => {
    asGrowth();
    h.fake.tables.bookings = [day(NEXT_DAY, 1, { status: "awaiting_trainer" })];
    await ask("trainer", NEXT_DAY);
    h.me = { id: "trainer-user", role: "trainer", full_name: "Trainer One", trainer_id: TRAINER };
    expect(await respondBooking(NEXT_DAY, false, "I am travelling that week.")).toEqual({ ok: expect.any(String) });
    expect(requests()[0]).toMatchObject({ status: "done", resolved_by: null });
  });
  it("cancelling the training closes a request to cancel it", async () => {
    asGrowth();
    await ask("cancel");
    asManager();
    await cancelTraining(form({ id: NEXT_DAY, reason: LONG_REASON }));
    expect(requests()[0]).toMatchObject({ status: "done" });
  });
  it("Growth can withdraw a waiting request", async () => {
    asGrowth();
    await ask();
    h.notified = [];
    const id = String(requests()[0].id);
    expect(await withdrawChangeRequest(form({ id }))).toEqual({ ok: "Request withdrawn." });
    expect(requests()[0]).toMatchObject({ status: "withdrawn" });
    expect(h.notified).toEqual([{ to: ["admin@meska.ai"], title: "Change request withdrawn: AI in HR" }]);
    expect(await withdrawChangeRequest(form({ id }))).toEqual({ error: expect.stringMatching(/already answered/) });
  });
  it("Growth can't answer its own request", async () => {
    asGrowth();
    await ask();
    await expect(resolveChangeRequest(form({ id: String(requests()[0].id), outcome: "done", note: "" }))).rejects.toThrow(/REDIRECT/);
    expect(requests()[0]).toMatchObject({ status: "open" });
  });
});

describe("adding the participant list after the deal was sent", () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Person ${i + 1}`, title: "", department: "HR" }));
  beforeEach(() => {
    h.fake.tables.deal_participants = [];
  });
  it("Growth adds it on its own deal and can replace it; the team and the content team are told", async () => {
    asGrowth();
    expect(await saveParticipants(NEXT_DAY, people(1))).toEqual({ ok: expect.stringMatching(/^Saved 1 participant\./) });
    expect(h.fake.tables.deal_participants).toMatchObject([{ deal_id: DEAL, position: 1, name: "Person 1", title: null, department: "HR" }]);
    expect(h.notified).toEqual([{ to: ["admin@meska.ai", "content@meska.ai"], title: "Participant list added: AI in HR" }]);
    await saveParticipants(NEXT_DAY, people(3));
    expect(h.fake.tables.deal_participants.map((p) => p.name)).toEqual(["Person 1", "Person 2", "Person 3"]);
    expect(h.notified.at(-1)!.title).toBe("Participant list updated: AI in HR");
    expect(h.audits).toEqual(["participants_updated", "participants_updated"]);
  });
  it("refuses an empty or broken list and leaves the saved one alone", async () => {
    asGrowth();
    await saveParticipants(NEXT_DAY, people(2));
    expect(await saveParticipants(NEXT_DAY, [])).toEqual({ error: expect.stringMatching(/no participants/) });
    expect(await saveParticipants(NEXT_DAY, "x")).toEqual({ error: expect.stringMatching(/participants file/) });
    expect(await saveParticipants(NEXT_DAY, [{ name: "  " }])).toEqual({ error: expect.stringMatching(/name is missing/) });
    expect(h.fake.tables.deal_participants).toHaveLength(2);
  });
  it("not on someone else's deal, and never a trainer or the content team", async () => {
    asGrowth("growth-2");
    expect(await saveParticipants(NEXT_DAY, people(1))).toEqual({ error: "Training not found." });
    for (const role of ["trainer", "content"]) {
      h.me = { ...h.me, role };
      await expect(saveParticipants(NEXT_DAY, people(1))).rejects.toThrow(/REDIRECT/);
    }
    expect(h.fake.tables.deal_participants).toEqual([]);
  });
});

describe("reassigning a training", () => {
  it("takes the trainer off the days still to come and leaves delivered days alone", async () => {
    expect(await reassignTraining(form({ id: DONE_DAY }))).toEqual({ ok: expect.stringMatching(/Trainer removed/) });
    for (const id of [NEXT_DAY, LAST_DAY]) expect(row(id)).toMatchObject({ status: "needs_trainer", trainer_id: null, approver_id: null, decided_at: null, trainer_comment: null, trainer_responded_at: null });
    expect(row(DONE_DAY)).toMatchObject({ status: "confirmed", trainer_id: TRAINER });
    expect(h.audits).toEqual(["trainer_removed", "trainer_removed"]);
  });
  it("tells the trainer for each day, and the team once", async () => {
    await reassignTraining(form({ id: NEXT_DAY }));
    expect(h.notified.filter((n) => n.to.includes("trainer@example.com"))).toHaveLength(2);
    const team = h.notified.filter((n) => n.to.includes("admin@meska.ai"));
    expect(team).toHaveLength(1);
    // the whole team on the deal: admins and Training Excellence, the content team, and the Growth requester
    expect(team[0].to).toEqual(["admin@meska.ai", "content@meska.ai", "growth@meska.ai"]);
  });
  it("skips a past day the trainer never reported on", async () => {
    h.fake.tables.bookings = [day(DONE_DAY, 1, { date: PAST }), day(NEXT_DAY, 2)];
    await reassignTraining(form({ id: NEXT_DAY }));
    expect(row(DONE_DAY)).toMatchObject({ trainer_id: TRAINER });
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: null });
  });
  it("does nothing when no upcoming day has a trainer", async () => {
    h.fake.tables.bookings = [day(NEXT_DAY, 1, { status: "needs_trainer", trainer_id: null })];
    expect(await reassignTraining(form({ id: NEXT_DAY }))).toEqual({ error: expect.stringMatching(/No upcoming day/) });
    expect(h.notified).toEqual([]);
  });
  it("only Training Excellence and admins may do it", async () => {
    for (const role of ["growth", "content", "trainer"]) {
      h.me = { ...h.me, role };
      await expect(reassignTraining(form({ id: NEXT_DAY }))).rejects.toThrow(/REDIRECT/);
    }
    expect(row(NEXT_DAY)).toMatchObject({ trainer_id: TRAINER });
  });
  it("refuses an unknown training", async () => expect(await reassignTraining(form({ id: "nope" }))).toEqual({ error: "Training not found." }));
});

describe("cancelling a training", () => {
  it("cancels what is left and keeps delivered days on record", async () => {
    expect(await cancelTraining(form({ id: NEXT_DAY, reason: LONG_REASON }))).toEqual({ ok: expect.stringMatching(/Training cancelled/) });
    expect(row(NEXT_DAY).status).toBe("cancelled");
    expect(row(LAST_DAY).status).toBe("cancelled");
    expect(row(DONE_DAY).status).toBe("confirmed");
    expect(h.audits).toEqual(["booking_cancelled", "booking_cancelled"]);
  });
  it("tells the trainer for each day, and the whole team once with the reason", async () => {
    await cancelTraining(form({ id: NEXT_DAY, reason: LONG_REASON }));
    expect(h.notified.filter((n) => n.to.includes("trainer@example.com")).map((n) => n.title)).toEqual(["Training cancelled: AI in HR — Day 2", "Training cancelled: AI in HR — Day 3"]);
    const team = h.notified.filter((n) => !n.to.includes("trainer@example.com"));
    expect(team).toEqual([{ to: ["admin@meska.ai", "content@meska.ai", "growth@meska.ai"], title: "Training cancelled: AI in HR (2 days)" }]);
  });
  it("leaves out the person who cancelled", async () => {
    h.me = { ...h.me, id: "admin-1", role: "admin" };
    await cancelTraining(form({ id: NEXT_DAY, reason: LONG_REASON }));
    expect(h.notified.at(-1)!.to).toEqual(["content@meska.ai", "growth@meska.ai"]);
  });
  it("keeps a past day the trainer confirmed, and cancels one that never had a trainer", async () => {
    h.fake.tables.bookings = [day(DONE_DAY, 1, { date: PAST }), day(NEXT_DAY, 2, { date: PAST, status: "needs_trainer", trainer_id: null })];
    await cancelTraining(form({ id: DONE_DAY, reason: LONG_REASON }));
    expect(row(DONE_DAY).status).toBe("confirmed");
    expect(row(NEXT_DAY).status).toBe("cancelled");
  });
  it("a reason that is too short changes nothing", async () => {
    expect(await cancelTraining(form({ id: NEXT_DAY, reason: "no" }))).toEqual({ error: expect.stringMatching(/short reason/) });
    expect(row(NEXT_DAY).status).toBe("awaiting_trainer");
    expect(row(LAST_DAY).status).toBe("confirmed");
  });
  it("does nothing when nothing is left to cancel", async () => {
    h.fake.tables.bookings = [day(DONE_DAY, 1, { date: PAST, finished_at: "2001-01-10T18:00:00Z" })];
    expect(await cancelTraining(form({ id: DONE_DAY, reason: LONG_REASON }))).toEqual({ error: expect.stringMatching(/No day/) });
  });
  it("only Training Excellence and admins may do it", async () => {
    h.me = { ...h.me, role: "growth" };
    await expect(cancelTraining(form({ id: NEXT_DAY, reason: LONG_REASON }))).rejects.toThrow(/REDIRECT/);
  });
});

describe("marking a day as delivered", () => {
  const TODAY_DAY = "66666666-6666-4666-8666-666666666664";
  const addAudio = async (id = TODAY_DAY) => {
    const u = (await createAudioUpload(id, "session.mp3")) as { path: string };
    return recordAudioFile(id, u.path, "session.mp3", 1000);
  };
  beforeEach(() => {
    h.me = { id: "trainer-user", role: "trainer", full_name: "Trainer One", trainer_id: TRAINER };
    h.fake.tables.bookings = [day(TODAY_DAY, 1, { date: PAST })];
  });

  const report = (over: Record<string, string> = {}) => ({ attended: "18", topics: "Prompting basics", engagement: "4", challenges: "", follow_up: "", brief: "It went well.", ...over });
  it("the audio is optional: a day is delivered with the report alone", async () => {
    expect(await submitBrief(TODAY_DAY, report())).toEqual({ ok: expect.stringMatching(/Marked as delivered.*report was sent/) });
    expect(row(TODAY_DAY).finished_at).toEqual(expect.any(String));
    expect(h.audits).toEqual(["brief_submitted"]);
  });
  it("needs the delivery report: attendance, topics and engagement", async () => {
    await addAudio();
    expect(await submitBrief(TODAY_DAY, report({ attended: "" }))).toEqual({ error: expect.stringMatching(/attended/) });
    expect(await submitBrief(TODAY_DAY, report({ topics: "  " }))).toEqual({ error: expect.stringMatching(/topics/) });
    expect(await submitBrief(TODAY_DAY, report({ engagement: "0" }))).toEqual({ error: expect.stringMatching(/engagement/) });
    expect(row(TODAY_DAY).finished_at).toBeNull();
  });
  it("delivered with both, and the team is told", async () => {
    expect(await addAudio()).toEqual({ ok: "Added session.mp3." });
    expect(await submitBrief(TODAY_DAY, report())).toEqual({ ok: expect.stringMatching(/Marked as delivered/) });
    expect(row(TODAY_DAY)).toMatchObject({
      brief: "It went well.",
      delivery_report: { attended: 18, topics: "Prompting basics", engagement: 4, challenges: "", follow_up: "" },
      finished_at: expect.any(String),
      brief_submitted_at: expect.any(String),
    });
    expect(h.notified).toContainEqual({ to: ["admin@meska.ai", "content@meska.ai", "growth@meska.ai"], title: "Training delivered: AI in HR — Day 1" });
    expect(h.audits).toEqual(["audio_uploaded", "brief_submitted"]);
  });
  it("notes are optional once the report and audio are there", async () => {
    await addAudio();
    const path = `${TODAY_DAY}/brief-1-notes.pdf`;
    await recordBriefFile(TODAY_DAY, path, "notes.pdf", 10);
    expect(await submitBrief(TODAY_DAY, report({ brief: "" }))).toEqual({ ok: expect.stringMatching(/Marked as delivered/) });
  });
  it("a day delivered before audio was required can still update its report", async () => {
    h.fake.tables.bookings = [day(TODAY_DAY, 1, { date: PAST, finished_at: "2001-01-10T18:00:00Z" })];
    expect(await submitBrief(TODAY_DAY, report({ brief: "Updated." }))).toEqual({ ok: expect.stringMatching(/Report updated/) });
  });
  it("audio must be an audio file under this day's own folder", async () => {
    expect(await createAudioUpload(TODAY_DAY, "session.pdf")).toEqual({ error: expect.stringMatching(/MP3/) });
    expect(await recordAudioFile(TODAY_DAY, `${TODAY_DAY}/brief-1-session.mp3`, "session.mp3", 1)).toEqual({ error: "Invalid upload." });
    expect(await recordAudioFile(TODAY_DAY, `${NEXT_DAY}/audio-1-session.mp3`, "session.mp3", 1)).toEqual({ error: "Invalid upload." });
    expect(await recordAudioFile(TODAY_DAY, `${TODAY_DAY}/audio-1-run.exe`, "run.exe", 1)).toEqual({ error: "Invalid upload." });
  });
  it("only the assigned trainer, and not before the day", async () => {
    h.me = { ...h.me, trainer_id: "someone-else" };
    expect(await createAudioUpload(TODAY_DAY, "session.mp3")).toEqual({ error: "Training not found." });
    h.me = { ...h.me, trainer_id: TRAINER };
    h.fake.tables.bookings = [day(TODAY_DAY, 1)];
    expect(await createAudioUpload(TODAY_DAY, "session.mp3")).toEqual({ error: expect.stringMatching(/once the training day/) });
  });
});

describe("Training Excellence adds the session audio", () => {
  const DAY = "66666666-6666-4666-8666-666666666665";
  const add = async (name = "session.mp3") => {
    const u = (await createTeamAudioUpload(DAY, name)) as { path: string; error?: string };
    return u.error ? u : recordTeamAudioFile(DAY, u.path, name, 1000);
  };
  beforeEach(() => {
    h.me = { id: "te-1", role: "approver", real_role: "approver", full_name: "TE Admin", trainer_id: null, team_admin_of: ["approver"], permissions: [] } as typeof h.me;
  });
  it("to any trainer's day, even after it was delivered, and logs it", async () => {
    h.fake.tables.bookings = [day(DAY, 1, { date: PAST, finished_at: "2001-01-10T18:00:00Z", trainer_id: "someone-else" })];
    expect(await add()).toEqual({ ok: "Added session.mp3." });
    expect(h.fake.tables.booking_materials).toContainEqual(expect.objectContaining({ booking_id: DAY, kind: "brief", uploaded_by: "te-1", file_path: expect.stringMatching(new RegExp(`^${DAY}/audio-`)) }));
    expect(h.audits).toEqual(["audio_uploaded"]);
  });
  it("only audio files, on any live day, past or upcoming, never a cancelled one", async () => {
    h.fake.tables.bookings = [day(DAY, 1, { date: PAST })];
    expect(await add("notes.pdf")).toEqual({ error: expect.stringMatching(/MP3/) });
    expect(await recordTeamAudioFile(DAY, `${NEXT_DAY}/audio-1-session.mp3`, "session.mp3", 1)).toEqual({ error: "Invalid upload." });
    h.fake.tables.bookings = [day(DAY, 1)];
    expect(await add()).not.toHaveProperty("error");
    h.fake.tables.bookings = [day(DAY, 1, { date: PAST, status: "cancelled" })];
    expect(await add()).toEqual({ error: expect.stringMatching(/cancelled/) });
  });
  it("is a Training Excellence access: other portals can't", async () => {
    h.fake.tables.bookings = [day(DAY, 1, { date: PAST })];
    for (const role of ["growth", "content"]) {
      h.me = { ...h.me, role } as typeof h.me;
      await expect(add()).rejects.toThrow(/REDIRECT/);
    }
  });
});

describe("deleting a training", () => {
  const asAdmin = () => void (h.me = { id: "admin-1", role: "admin", real_role: "admin", full_name: "Admin", trainer_id: null } as typeof h.me);

  it("only company admins can delete, and only after typing DELETE", async () => {
    await expect(deleteTraining(form({ id: NEXT_DAY, confirm: "DELETE" }))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(h.fake.tables.bookings).toHaveLength(3);
    asAdmin();
    expect(await deleteTraining(form({ id: NEXT_DAY, confirm: "delet" }))).toEqual({ error: "Type DELETE to confirm." });
    expect(h.fake.tables.bookings).toHaveLength(3);
  });

  it("removes the deal, every day and what hangs off them, then returns to the dashboard", async () => {
    asAdmin();
    h.fake.tables.deals = [{ id: DEAL, company_name: "Aman", proposal_path: "growth-1/p.pdf" }];
    h.fake.tables.deal_participants = [{ deal_id: DEAL, name: "A" }];
    h.fake.tables.deal_content = [{ deal_id: DEAL, file_path: `deals/${DEAL}/guide.pdf` }];
    h.fake.tables.booking_materials = [{ id: "m1", booking_id: DONE_DAY, file_path: `${DONE_DAY}/brief-1.pdf`, kind: "brief" }];
    h.fake.tables.notifications = [{ id: "n1", link: `/bookings/${NEXT_DAY}` }, { id: "n2", link: "/bookings/other" }];
    await expect(deleteTraining(form({ id: NEXT_DAY, confirm: "DELETE" }))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(h.fake.tables.bookings).toHaveLength(0);
    expect(h.fake.tables.deals).toHaveLength(0);
    expect(h.fake.tables.deal_participants).toHaveLength(0);
    expect(h.fake.tables.deal_content).toHaveLength(0);
    expect(h.fake.tables.booking_materials).toHaveLength(0);
    expect(h.fake.tables.notifications.map((n) => n.id)).toEqual(["n2"]);
    expect(h.audits).toEqual(["training_deleted"]);
    expect(h.notified).toEqual([]);
  });
});

describe("Follow every training (growth.oversee)", () => {
  beforeEach(() => {
    h.fake.tables.app_users = [{ id: "admin-1", roles: ["admin"] }];
    h.free = [{ id: TRAINER, full_name: "Trainer One" }];
    h.me = { id: "director", role: "growth", real_role: "growth", full_name: "Director", trainer_id: null, team_admin_of: [], permissions: ["growth.oversee"] } as typeof h.me;
  });
  const fields = (id: string, over: Record<string, string> = {}) => form({ id, date: "2099-02-10", start: "10:00", end: "15:00", location: "Cairo", ...over });
  it("moves a training an admin created, but never picks the trainer, cancels, or edits a delivered day", async () => {
    row(LAST_DAY).created_by = "admin-1";
    expect(await editBooking(fields(LAST_DAY, { trainer_id: "none" }))).toEqual({ error: expect.stringMatching(/Training Excellence assigns the trainer/) });
    expect(await cancelBooking(form({ id: LAST_DAY, reason: LONG_REASON }))).toEqual({ error: "Booking not found." });
    expect(await editBooking(fields(DONE_DAY))).toEqual({ error: "Booking not found." });
    expect(await editBooking(fields(LAST_DAY))).toEqual({ ok: expect.stringMatching(/confirm the new date/) });
    expect(row(LAST_DAY)).toMatchObject({ date: "2099-02-10", status: "awaiting_trainer", trainer_id: TRAINER });
  });
});

describe("Edit Growth trainings (growth.edit)", () => {
  const NEW_DATE = "2099-02-10";
  const fields = (id: string, over: Record<string, string> = {}) => form({ id, date: NEW_DATE, start: "10:00", end: "15:00", location: "Cairo", ...over });
  beforeEach(() => {
    h.fake.tables.app_users = [
      { id: "growth-1", roles: ["growth"] },
      { id: "growth-lead", roles: ["growth"] },
      { id: "admin-1", roles: ["admin"] },
    ];
    h.free = [{ id: TRAINER, full_name: "Trainer One" }];
    h.me = { id: "growth-lead", role: "growth", real_role: "growth", full_name: "Lead", trainer_id: null, team_admin_of: ["growth"] } as typeof h.me;
  });
  const lose = () => void (h.me = { ...h.me, team_admin_of: [], permissions: ["growth.new_deal"] } as typeof h.me);

  it("the portal admin moves a confirmed training another member created; the trainer confirms again", async () => {
    expect(await editBooking(fields(LAST_DAY))).toEqual({ ok: expect.stringMatching(/confirm the new date/) });
    expect(row(LAST_DAY)).toMatchObject({ date: NEW_DATE, status: "awaiting_trainer", trainer_id: TRAINER });
  });
  it("still can't pick the trainer or cancel", async () => {
    expect(await editBooking(fields(LAST_DAY, { trainer_id: "none" }))).toEqual({ error: expect.stringMatching(/Training Excellence assigns the trainer/) });
    expect(await cancelBooking(form({ id: LAST_DAY, reason: LONG_REASON }))).toEqual({ error: "Booking not found." });
    expect(row(LAST_DAY)).toMatchObject({ date: FUTURE, status: "confirmed" });
  });
  it("growth.edit alone: not on trainings an admin created, nor on delivered days", async () => {
    h.me = { ...h.me, team_admin_of: [], permissions: ["growth.edit"] } as typeof h.me;
    row(LAST_DAY).created_by = "admin-1";
    expect(await editBooking(fields(LAST_DAY))).toEqual({ error: "Booking not found." });
    expect(await editBooking(fields(DONE_DAY))).toEqual({ error: "Booking not found." });
  });
  it("not for a member without the access", async () => {
    lose();
    expect(await editBooking(fields(LAST_DAY))).toEqual({ error: "Booking not found." });
    expect(row(LAST_DAY).date).toBe(FUTURE);
  });
});

describe("reopening a delivered training", () => {
  const SECOND = "66666666-6666-4666-8666-666666666665";
  const DONE = "2001-01-10T18:00:00Z";
  const REPORT = { attended: 18, topics: "Prompting", engagement: 4, challenges: "", follow_up: "" };
  const delivered = { date: PAST, finished_at: DONE, brief_submitted_at: DONE, delivery_report: REPORT };
  const asAdmin = () => void (h.me = { id: "admin-9", role: "admin", real_role: "admin", full_name: "Amr", trainer_id: null } as typeof h.me);
  beforeEach(() => {
    asAdmin();
    h.fake.tables.bookings = [day(DONE_DAY, 1, delivered), day(SECOND, 2, delivered), day(NEXT_DAY, 3)];
  });
  it("reopens one day, keeps its report, and tells the trainer and the team", async () => {
    expect(await reopenTraining(form({ id: DONE_DAY, day: DONE_DAY, reason: "Fix the attendance" }))).toEqual({ ok: expect.stringMatching(/Reopened Day 1/) });
    expect(row(DONE_DAY)).toMatchObject({ finished_at: null, status: "confirmed", delivery_report: REPORT, brief_submitted_at: DONE, delivery_reminder_sent_at: null });
    expect(row(SECOND).finished_at).toBe(DONE);
    expect(h.audits).toEqual(["training_reopened"]);
    expect(h.notified).toEqual([
      { to: ["trainer@example.com"], title: "Please update your report: AI in HR — Day 1" },
      { to: ["admin@meska.ai", "content@meska.ai", "growth@meska.ai"], title: "Amr reopened AI in HR" },
    ]);
  });
  it("reopens every delivered day at once and leaves the others alone", async () => {
    expect(await reopenTraining(form({ id: DONE_DAY, day: "all", reason: "Fix both reports" }))).toEqual({ ok: expect.stringMatching(/Reopened 2 days/) });
    expect([row(DONE_DAY).finished_at, row(SECOND).finished_at]).toEqual([null, null]);
    expect(h.audits).toEqual(["training_reopened", "training_reopened"]);
  });
  it("the trainer edits the report and the day is delivered again", async () => {
    await reopenTraining(form({ id: DONE_DAY, day: DONE_DAY, reason: "Fix the attendance" }));
    h.notified = [];
    h.me = { id: "trainer-user", role: "trainer", full_name: "Trainer One", trainer_id: TRAINER };
    expect(await submitBrief(DONE_DAY, { attended: "20", topics: "Prompting", engagement: "5", challenges: "", follow_up: "", brief: "" })).toEqual({ ok: expect.stringMatching(/Marked as delivered/) });
    expect(row(DONE_DAY)).toMatchObject({ finished_at: expect.any(String), delivery_report: { ...REPORT, attended: 20, engagement: 5 } });
    expect(h.notified[0].title).toBe("Report updated and delivered again: AI in HR — Day 1");
  });
  it("needs a note, and a day that is delivered", async () => {
    expect(await reopenTraining(form({ id: DONE_DAY, day: DONE_DAY, reason: " " }))).toEqual({ error: expect.stringMatching(/what to change/) });
    expect(await reopenTraining(form({ id: NEXT_DAY, day: NEXT_DAY, reason: "Fix the report" }))).toEqual({ error: expect.stringMatching(/no delivered day/) });
    expect(row(DONE_DAY).finished_at).toBe(DONE);
    expect(h.notified).toEqual([]);
  });
  it("only company admins may do it", async () => {
    for (const role of ["approver", "growth", "content", "trainer"]) {
      h.me = { ...h.me, role };
      await expect(reopenTraining(form({ id: DONE_DAY, day: DONE_DAY, reason: "Fix the report" }))).rejects.toThrow(/REDIRECT/);
    }
    h.me = { id: "x", role: "admin", real_role: "approver", full_name: "X", trainer_id: null } as typeof h.me;
    expect(await reopenTraining(form({ id: DONE_DAY, day: DONE_DAY, reason: "Fix the report" }))).toEqual({ error: expect.stringMatching(/company admins/) });
    expect(row(DONE_DAY).finished_at).toBe(DONE);
  });
});

describe("a trainer answers several days at once", () => {
  const OTHER_DEAL = "55555555-5555-4555-8555-555555555556";
  const days = () => [
    day(DONE_DAY, 1, { status: "awaiting_trainer" }),
    day(NEXT_DAY, 2, { status: "awaiting_trainer" }),
    day(LAST_DAY, 1, { status: "awaiting_trainer", deal_id: OTHER_DEAL, program_name: "Copilot" }),
  ];
  beforeEach(() => {
    h.fake.tables.bookings = days();
    h.notified = [];
    h.audits = [];
    h.me = { id: "trainer-user", role: "trainer", full_name: "Trainer One", trainer_id: TRAINER };
  });
  it("confirms only the ticked days, with one message per training", async () => {
    expect(await respondBookings([DONE_DAY, NEXT_DAY], true, "")).toEqual({ ok: "Thank you, 2 training days are confirmed." });
    expect([row(DONE_DAY).status, row(NEXT_DAY).status, row(LAST_DAY).status]).toEqual(["confirmed", "confirmed", "awaiting_trainer"]);
    expect(h.notified.map((n) => n.title)).toEqual(["Trainer One confirmed AI in HR — 2 days"]);
    expect(h.audits).toEqual(["booking_confirmed", "booking_confirmed"]);
  });
  it("tells each training's team about its own days", async () => {
    await respondBookings([DONE_DAY, NEXT_DAY, LAST_DAY], true, "");
    expect(h.notified.map((n) => n.title)).toEqual(["Trainer One confirmed AI in HR — 2 days", "Trainer One confirmed Copilot — Day 1"]);
  });
  it("declines the ticked days with one reason, and needs it", async () => {
    expect(await respondBookings([NEXT_DAY, LAST_DAY], false, " ")).toEqual({ error: expect.stringMatching(/tell us why/) });
    expect(row(NEXT_DAY)).toMatchObject({ status: "awaiting_trainer", trainer_id: TRAINER });
    expect(await respondBookings([NEXT_DAY, LAST_DAY], false, "Travelling")).toEqual({ ok: expect.stringMatching(/2 training days/) });
    for (const id of [NEXT_DAY, LAST_DAY]) expect(row(id)).toMatchObject({ status: "needs_trainer", trainer_id: null, trainer_comment: "Trainer One declined: Travelling" });
    expect(row(DONE_DAY)).toMatchObject({ status: "awaiting_trainer", trainer_id: TRAINER });
  });
  it("leaves alone days that were cancelled, or belong to another trainer", async () => {
    Object.assign(row(NEXT_DAY), { status: "cancelled" });
    Object.assign(row(LAST_DAY), { trainer_id: "33333333-3333-4333-8333-333333333334" });
    expect(await respondBookings([DONE_DAY, NEXT_DAY, LAST_DAY], true, "")).toEqual({ ok: expect.stringMatching(/confirmed\. The others no longer/) });
    expect([row(DONE_DAY).status, row(NEXT_DAY).status, row(LAST_DAY).status]).toEqual(["confirmed", "cancelled", "awaiting_trainer"]);
    expect(await respondBookings([LAST_DAY], true, "")).toEqual({ error: "Booking not found." });
    expect(await respondBookings([], true, "")).toEqual({ error: "Booking not found." });
  });
});
