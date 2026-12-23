// The daily job end to end on an in-memory database: nothing reaches the client without an approval, and
// each email reaches them once.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./support/fake-db";

const state = vi.hoisted(() => ({ db: null as unknown as { client: unknown }, mail: [] as { to: string; subject: string; cc?: string }[], ok: true }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("404"); } }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => null }));
vi.mock("@/lib/certificates", () => ({ certificateSettings: async () => ({ managers: ["amr"] }) }));
vi.mock("@/lib/scoring", () => ({ getSetting: async (_: string, d: unknown) => d }));
vi.mock("@/lib/supabase", () => ({
  db: () => state.db.client,
  fetchAll: async (page: (a: number, b: number) => PromiseLike<{ data: unknown; error: unknown }>) => page(0, 999),
}));
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<object>()),
  sendEmail: async (to: string, subject: string, _h: string, _a: unknown, o: { cc?: string } = {}) => {
    state.mail.push({ to, subject, cc: o.cc });
    return state.ok;
  },
}));

const { runClientEmails, clientTraining, approveClientEmail, sendClientEmail, emailFor } = await import("@/lib/client-emails");

const AMR = { id: "amr", email: "amr@meska.test" };
const CLIENT = "ahmed@ebi.test";
let fake: ReturnType<typeof createFakeDb>;
const toClient = () => state.mail.filter((m) => m.to === CLIENT);
const toAmr = () => state.mail.filter((m) => m.to === AMR.email).map((m) => m.subject);
const book = (id: string, date: string, x: object = {}) => ({ id, deal_id: "d1", batch_id: null, program_name: "AI for Fraud", date, start_time: "10:00:00", end_time: "15:00:00", location: "EBI Office", meeting_link: null, status: "confirmed", contact_name: "Ahmed Samir", contact_email: CLIENT, trainer_id: "t1", ...x });
async function approve(kind: "confirmation" | "reminder", on: string) {
  const t = (await clientTraining("b1"))!;
  const m = emailFor(t, kind);
  expect(await approveClientEmail(t, kind, { subject: m.subject, body: m.body, to: CLIENT }, AMR.id, on)).toBe(true);
}

beforeEach(() => {
  fake = createFakeDb({ trainers: [{ id: "t1", full_name: "Sara Ali" }] });
  fake.tables.app_users = [{ ...AMR, full_name: "Amr K", roles: ["admin"] }];
  fake.tables.deals = [{ id: "d1", company_name: "EBI", client_needs: null, segment: "b2b" }];
  fake.tables.bookings = [book("b1", "2027-01-10"), book("b2", "2027-01-11")];
  Object.assign(state, { db: fake, mail: [], ok: true });
});

describe("client emails, day by day", () => {
  it("asks Amr first, sends after the approval, and each email goes once", async () => {
    await runClientEmails("2027-01-02");
    expect(toClient()).toHaveLength(0);
    expect(toAmr()).toEqual(["Ready to send: dates confirmation — EBI — AI for Fraud"]);
    await runClientEmails("2027-01-03"); // no second alert
    expect(toAmr()).toHaveLength(1);

    await approve("confirmation", "2027-01-04");
    await runClientEmails("2027-01-03"); // not its day yet
    expect(toClient()).toHaveLength(0);
    await runClientEmails("2027-01-04");
    await runClientEmails("2027-01-04");
    await runClientEmails("2027-01-05");
    expect(toClient()).toEqual([{ to: CLIENT, subject: "Welcome to Meska AI: your confirmed training dates", cc: AMR.email }]);

    await runClientEmails("2027-01-08"); // 2 days before: the reminder is ready, still not sent
    expect(toAmr()[1]).toMatch(/^Ready to send: training reminder/);
    expect(toClient()).toHaveLength(1);
    await approve("reminder", "2027-01-09");
    await runClientEmails("2027-01-09");
    await runClientEmails("2027-01-09");
    expect(toClient()).toHaveLength(2);
    expect(toClient()[1].subject).toBe("Reminder: your Meska AI training starts on Sunday 10 January");
  });

  it("the trainer hasn't answered: Amr isn't asked early, but his approval still sends it", async () => {
    fake.tables.bookings = [book("b1", "2027-01-10", { status: "awaiting_trainer" }), book("b2", "2027-01-11")];
    await runClientEmails("2027-01-02");
    expect(toAmr()).toHaveLength(0);
    await approve("confirmation", "2027-01-03");
    await runClientEmails("2027-01-03");
    expect(toClient()).toHaveLength(1);
    await runClientEmails("2027-01-08");
    expect(toAmr()).toEqual([expect.stringMatching(/^Ready to send: training reminder/)]);
  });

  it("a trainer who declines after the approval stops the email", async () => {
    fake.tables.bookings = [book("b1", "2027-01-10", { status: "awaiting_trainer" }), book("b2", "2027-01-11")];
    await approve("confirmation", "2027-01-05");
    fake.tables.bookings[0].status = "needs_trainer";
    await runClientEmails("2027-01-05");
    expect(toClient()).toHaveLength(0);
  });

  it("never approved: never sent, and Amr is reminded daily from 4 days before, once a day", async () => {
    for (const d of ["2027-01-02", "2027-01-05", "2027-01-06", "2027-01-06", "2027-01-07", "2027-01-08"]) await runClientEmails(d);
    expect(toClient()).toHaveLength(0);
    expect(toAmr().filter((s) => s.startsWith("Action needed"))).toHaveLength(3);
  });

  it("a date that moves after the approval stops the email and asks again", async () => {
    await runClientEmails("2027-01-02");
    await approve("confirmation", "2027-01-03");
    fake.tables.bookings[1].date = "2027-01-14";
    await runClientEmails("2027-01-03");
    expect(toClient()).toHaveLength(0);
    expect(toAmr()).toHaveLength(2);
  });

  it("a date that moves after it was sent offers an updated email", async () => {
    const t = (await clientTraining("b1"))!;
    expect(await sendClientEmail(t, "confirmation", { ...emailFor(t, "confirmation"), to: CLIENT }, AMR)).toBe("sent");
    expect(await sendClientEmail(t, "confirmation", { ...emailFor(t, "confirmation"), to: CLIENT }, AMR)).toBe("taken");
    fake.tables.bookings[1].date = "2027-01-14";
    await runClientEmails("2027-01-03");
    expect(toAmr()).toEqual(["Dates changed: updated client email ready — EBI — AI for Fraud"]);
    expect(emailFor((await clientTraining("b1"))!, "confirmation").subject).toMatch(/^Updated dates/);
    expect(toClient()).toHaveLength(1);
  });

  it("the Growth member who created the training is in CC, also on an email approved before", async () => {
    await approve("confirmation", "2027-01-04");
    fake.tables.app_users.push({ id: "fatma", email: "Fatma@meska.test", full_name: "Fatma N", roles: ["growth"] });
    for (const b of fake.tables.bookings) b.created_by = "fatma";
    await runClientEmails("2027-01-04");
    expect(toClient().map((m) => m.cc)).toEqual(["amr@meska.test, fatma@meska.test"]);
  });

  it("only a current Growth member is added, and nobody twice", async () => {
    const send = async (by: string) => {
      for (const b of fake.tables.bookings) b.created_by = by;
      fake.tables.client_emails = [];
      const t = (await clientTraining("b1"))!;
      await sendClientEmail(t, "confirmation", { ...emailFor(t, "confirmation"), to: CLIENT }, AMR);
      return toClient().at(-1)!.cc;
    };
    fake.tables.app_users.push({ id: "left", email: "left@meska.test", full_name: "Left", roles: [] });
    expect(await send("left")).toBe(AMR.email);
    expect(await send("amr")).toBe(AMR.email);
    fake.tables.app_users[0].roles = ["admin", "growth"];
    expect(await send("amr")).toBe(AMR.email);
  });

  it("a failed send isn't recorded as sent", async () => {
    state.ok = false;
    const t = (await clientTraining("b1"))!;
    expect(await sendClientEmail(t, "confirmation", { ...emailFor(t, "confirmation"), to: CLIENT }, AMR)).toBe("failed");
    expect((await clientTraining("b1"))!.confirmation!.sent_at).toBeNull();
  });
});
