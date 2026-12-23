import { describe, expect, it } from "vitest";
import { clientEmailHtml } from "@/lib/certificate";
import { autoSendOn, blockers, confirmationDraft, confirmationStage, daysSignature, needsNudge, placeOf, reminderDraft, reminderStage, sendBy, timeText, type ClientDay } from "@/lib/client-email";

const day = (date: string, x: Partial<ClientDay> = {}): ClientDay => ({ date, start_time: "10:00:00", end_time: "15:00:00", location: "EBI Office", meeting_link: null, status: "confirmed", trainer: "Sara Ali", ...x });
const days = [day("2026-12-27"), day("2026-12-28")];
const t = { client: "EBI", program: "AI for Fraud", contactName: "Dr. Ahmed Samir", needs: null, days };
const base = { days, contactEmail: "a@ebi.test", confirmation: null, reminder: null };
const row = (x: object) => ({ approved_at: null, approved_signature: null, sent_at: null, days_signature: null, ...x });
const sig = daysSignature(days);

describe("the dates confirmation", () => {
  it("welcomes the client with every day, its time and the place, and no topics", () => {
    const { subject, body } = confirmationDraft(t);
    expect(subject).toBe("Welcome to Meska AI: your confirmed training dates");
    expect(body).toContain("Dear Dr. Ahmed,");
    expect(body).toContain("| 1 | Sunday, 27 December 2026 | 10:00 AM – 3:00 PM |");
    expect(body).toContain("**Location:** EBI Office");
    expect(body).not.toMatch(/topic|cover/i);
    const html = clientEmailHtml(body, "Your training is confirmed");
    expect(html).toContain('bgcolor="#0B1E3A"');
    expect(html.match(/<tr><td style="padding:9px/g)).toHaveLength(2);
  });
  it("lists the place per day when the days differ", () => {
    expect(confirmationDraft({ ...t, days: [day("2026-12-27"), day("2026-12-28", { location: "Online" })] }).body).toContain("| Location |");
  });
  it("gives Saudi clients their own time", () => {
    expect(timeText(days[0], true)).toBe("11:00 AM – 4:00 PM KSA (10:00 AM – 3:00 PM Cairo)");
  });
  it("keeps the client's data from becoming HTML", () => {
    expect(clientEmailHtml(confirmationDraft({ ...t, client: "<b>X</b>" }).body)).toContain("&lt;b&gt;X");
  });
});

describe("places", () => {
  it("treats a place that isn't settled as missing", () => {
    expect(placeOf(day("2026-12-27", { location: "Not Confirmed yet" }))).toBeNull();
    expect(placeOf(day("2026-12-27", { location: "Knauf premises (address TBC with client)" }))).toBeNull();
    expect(placeOf(day("2026-12-27", { location: "Online" }))).toBeNull();
  });
  it("turns links into words", () => {
    expect(placeOf(day("2026-12-27", { location: "https://maps.app.goo.gl/x?a=1" }))).toBe("[Open the map](https://maps.app.goo.gl/x?a=1)");
    expect(clientEmailHtml(reminderDraft({ ...t, days: [day("2026-12-27", { meeting_link: "https://zoom.us/j/1?pwd=a&b=2" })] }).body)).toContain('<a href="https://zoom.us/j/1?pwd=a&amp;b=2"');
  });
});

describe("stages of the confirmation", () => {
  const at = (today: string, x: object = {}) => confirmationStage({ ...base, today, ...x });
  it("is due 3 days before Day 1", () => {
    expect(sendBy("2026-12-27")).toBe("2026-12-24");
    expect(at("2026-12-24")).toBe("ready");
    expect(at("2026-12-25")).toBe("late");
  });
  it("waits for every trainer, then for the contact", () => {
    expect(at("2026-12-20", { days: [days[0], day("2026-12-28", { status: "awaiting_trainer" })] })).toBe("waiting");
    expect(at("2026-12-20", { contactEmail: "" })).toBe("missing");
  });
  it("an approval or a sent email counts only for the dates it was about", () => {
    const moved = [days[0], day("2026-12-29")];
    const ok = { confirmation: row({ approved_at: "x", approved_signature: sig }) };
    const sent = { confirmation: row({ sent_at: "2026-12-20T08:00:00Z", days_signature: sig }) };
    expect(at("2026-12-20", ok)).toBe("scheduled");
    expect(at("2026-12-20", { ...ok, days: moved })).toBe("ready");
    expect(at("2026-12-20", sent)).toBe("sent");
    expect(at("2026-12-20", { ...sent, days: moved })).toBe("changed");
    // a Zoom link added after it was sent isn't a change
    const online = [day("2026-12-27", { location: "Online" })];
    expect(daysSignature(online)).toBe(daysSignature([{ ...online[0], meeting_link: "https://zoom.us/j/1" }]));
  });
});

describe("stages of the reminder", () => {
  const sent = { confirmation: row({ sent_at: "2026-12-20T08:00:00Z", days_signature: sig }) };
  const at = (today: string, x: object = {}) => reminderStage({ ...base, ...sent, today, ...x });
  it("is ready 2 days before Day 1, after the confirmation", () => {
    expect(at("2026-12-24")).toBe("later");
    expect(at("2026-12-25")).toBe("ready");
    expect(at("2026-12-25", { confirmation: null })).toBe("later");
    expect(at("2026-12-27")).toBe("skipped");
  });
  it("needs the link of an online day", () => {
    const online = [day("2026-12-27", { location: "Online" })];
    expect(at("2026-12-25", { days: online })).toBe("missing");
    expect(blockers("reminder", { days: online, contactEmail: "a@b.c" })).toEqual(["the meeting link for Day 1"]);
  });

  it("a trainer who hasn't answered is a warning; a day with no trainer stops the emails", () => {
    const wait = [day("2026-12-27", { status: "awaiting_trainer", trainer: "Sara Ali" })];
    for (const kind of ["confirmation", "reminder"] as const) {
      expect(blockers(kind, { days: wait, contactEmail: "a@b.c" })).toEqual([]);
      expect(blockers(kind, { days: [day("2026-12-27", { status: "needs_trainer" })], contactEmail: "a@b.c" })).toEqual(["a trainer on 1 day"]);
    }
    const t = { client: "EBI", program: "AI", contactName: "Ahmed", needs: null };
    expect(reminderDraft({ ...t, days: wait }).body).not.toContain("Sara Ali");
    expect(reminderDraft({ ...t, days: [{ ...wait[0], status: "confirmed" }] }).body).toContain("Sara Ali");
  });
  it("isn't needed when the confirmation itself went out the day before", () => {
    expect(at("2026-12-26", { confirmation: row({ sent_at: "2026-12-26T08:00:00Z", days_signature: sig }) })).toBe("skipped");
  });
});

describe("when a confirmed email goes out", () => {
  it("the confirmation goes with the next 9 AM job", () => {
    expect(autoSendOn("confirmation", "2026-12-27", "2026-12-20", "08:30")).toBe("2026-12-20");
    expect(autoSendOn("confirmation", "2026-12-27", "2026-12-20", "14:00")).toBe("2026-12-21");
    expect(autoSendOn("confirmation", "2026-12-27", "2026-12-26", "14:00")).toBeNull();
  });
  it("the reminder goes the day before, or at once when that has passed", () => {
    expect(autoSendOn("reminder", "2026-12-27", "2026-12-25", "14:00")).toBe("2026-12-26");
    expect(autoSendOn("reminder", "2026-12-27", "2026-12-26", "14:00")).toBeNull();
  });
  it("nags from 4 days before until someone acts", () => {
    expect(needsNudge("confirmation", "ready", 5)).toBe(false);
    expect(needsNudge("confirmation", "ready", 4)).toBe(true);
    expect(needsNudge("confirmation", "scheduled", 4)).toBe(false);
    expect(needsNudge("confirmation", "late", 1)).toBe(true);
    expect(needsNudge("reminder", "ready", 1)).toBe(true);
  });
});
