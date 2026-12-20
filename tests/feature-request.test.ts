import { describe, expect, it } from "vitest";
import { isLate, matches, readAnswer, readRequest, type Status } from "@/lib/feature-request";

const ME = "33333333-3333-4333-8333-333333333333";
const IMG = `${ME}/44444444-4444-4444-8444-444444444444.png`;
const good = { kind: "idea", area: "trainer", title: " Dark  mode ", description: "A dark theme for evenings." };

describe("sending a request", () => {
  it("cleans what was typed", () => {
    expect(readRequest({ ...good, images: [IMG] }, ME)).toEqual({ kind: "idea", area: "trainer", title: "Dark mode", description: "A dark theme for evenings.", images: [IMG] });
  });
  it.each([
    [{ kind: "bug" }, /new feature or a problem/],
    [{ area: "toString" }, /related to/],
    [{ title: "x" }, /title/],
    [{ description: "short" }, /Describe/],
    [{ images: [IMG.replace("3333", "4444")] }, /upload/],
    [{ images: [`${ME}/../x.png`] }, /upload/],
    [{ images: [1, 2, 3, 4].map((n) => IMG.replace("4444.", `444${n}.`)) }, /up to 3/],
  ])("refuses %j", (x, why) => {
    expect(readRequest({ ...good, ...x }, ME)).toEqual({ error: expect.stringMatching(why) });
  });
});

describe("answering", () => {
  const now = { status: "new" as Status, expected_on: null };
  const answer = (x: object, n: { status: Status; expected_on: string | null } = now) => readAnswer({ status: "new", expected_on: "", message: "", ...x }, n, "2026-12-20");
  it("takes a status, a date, a reply, or a mix", () => {
    expect(answer({ status: "planned", expected_on: "2027-01-10" })).toEqual({ status: "planned", expected_on: "2027-01-10", message: null });
    expect(answer({ message: " Thanks " })).toEqual({ status: "new", expected_on: null, message: "Thanks" });
  });
  it("drops the date once it's done or declined", () => {
    expect(answer({ status: "done", expected_on: "2027-01-10" })).toMatchObject({ expected_on: null });
  });
  it("refuses an empty answer, a decline without a reason, a past date and a hand-made merge", () => {
    expect(answer({})).toEqual({ error: expect.stringMatching(/Nothing changed/) });
    expect(answer({ status: "declined" })).toEqual({ error: expect.stringMatching(/reason/) });
    expect(answer({ status: "planned", expected_on: "2026-12-19" })).toEqual({ error: expect.stringMatching(/passed/) });
    expect(answer({ status: "merged", message: "x" })).toEqual({ error: expect.stringMatching(/status/) });
  });
  it("a date that passed doesn't block a reply, and shows as late", () => {
    const late = { status: "planned" as Status, expected_on: "2026-12-01" };
    expect(answer({ status: "in_progress", expected_on: "2026-12-01" }, late)).toMatchObject({ status: "in_progress" });
    expect(isLate(late, "2026-12-20")).toBe(true);
    expect(isLate({ ...late, status: "done" }, "2026-12-20")).toBe(false);
  });
});

it("the dashboard filters by status, role, person, type and text", () => {
  const r = { status: "planned" as Status, created_by_role: "growth", created_by: ME, kind: "idea" as const, title: "Dark mode", description: "x", created_by_name: "Fatma" };
  const f = { status: "", role: "", person: "", kind: "", q: "" };
  expect(matches(r, f)).toBe(true);
  expect(matches({ ...r, status: "done" }, f)).toBe(false); // only open ones by default
  expect(matches({ ...r, status: "merged" }, { ...f, status: "all" })).toBe(true);
  expect(matches(r, { ...f, status: "new" })).toBe(false);
  expect(matches(r, { ...f, role: "trainer" })).toBe(false);
  expect(matches(r, { ...f, person: "someone" })).toBe(false);
  expect(matches(r, { ...f, kind: "problem" })).toBe(false);
  expect(matches(r, { ...f, role: "growth", q: "FATMA" })).toBe(true);
});
