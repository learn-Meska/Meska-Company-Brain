// Content and audio on a B2C session's ticket: who uploads, downloads and removes, and which paths are accepted.
import { describe, expect, it } from "vitest";
import { b2cFilePath, b2cUploadProblem, deletesB2CFiles, seesB2CFiles, validB2CPath } from "@/lib/b2c-files";

const user = (o: Partial<{ role: string; real_role: string; permissions: string[]; trainer_id: string | null }>) => ({
  id: "u1", role: "trainer", real_role: "trainer", permissions: [] as string[], trainer_id: null as string | null, ...o,
});
const team = user({ role: "approver", real_role: "approver", permissions: ["te.dashboard", "te.assign"] });
const viewer = user({ role: "approver", real_role: "approver", permissions: ["te.dashboard"] });
const trainer = user({ trainer_id: "t9" });
const S = "11111111-1111-4111-8111-111111111111";
const s = (o = {}) => ({ trainer_id: "t9", status: "confirmed", date: "2026-12-09", ...o });
const today = "2026-12-09";

describe("B2C files", () => {
  it("content is shared by the booking team only", () => {
    expect(b2cUploadProblem(team, s(), "content", today)).toBeNull();
    expect(b2cUploadProblem(user({ role: "admin", real_role: "admin" }), s(), "content", today)).toBeNull();
    expect(b2cUploadProblem(trainer, s(), "content", today)).toMatch(/booking team/);
    expect(b2cUploadProblem(viewer, s(), "content", today)).toMatch(/booking team/);
  });
  it("audio comes from the team, or the session's own trainer once it has come and is confirmed", () => {
    expect(b2cUploadProblem(team, s({ date: "2026-12-20" }), "audio", today)).toBeNull();
    expect(b2cUploadProblem(trainer, s(), "audio", today)).toBeNull();
    expect(b2cUploadProblem(trainer, s({ date: "2026-12-20" }), "audio", today)).toMatch(/day has come/);
    expect(b2cUploadProblem(trainer, s({ status: "awaiting_trainer" }), "audio", today)).toMatch(/Confirm/);
    expect(b2cUploadProblem(user({ trainer_id: "t1" }), s(), "audio", today)).toMatch(/trainer/);
    expect(b2cUploadProblem(team, s({ status: "cancelled" }), "audio", today)).toMatch(/cancelled/);
  });
  it("only the team and the session's trainer download; only the team removes", () => {
    expect(seesB2CFiles(viewer, s())).toBe(true);
    expect(seesB2CFiles(trainer, s())).toBe(true);
    expect(seesB2CFiles(user({ trainer_id: "t1" }), s())).toBe(false);
    expect(deletesB2CFiles(team)).toBe(true);
    expect(deletesB2CFiles(trainer)).toBe(false);
  });
  it("accepts only paths this session's upload could make", () => {
    const content = b2cFilePath(S, "content", "Slides – week 1.pptx", 1765000000000);
    const audio = b2cFilePath(S, "audio", "rec.m4a", 1765000000000);
    expect(content).toBe(`b2c/${S}/1765000000000-Slides _ week 1.pptx`);
    expect(validB2CPath(S, "content", content)).toBe(true);
    expect(validB2CPath(S, "audio", audio)).toBe(true);
    expect(validB2CPath(S, "audio", content)).toBe(false);
    expect(validB2CPath(S, "content", `b2c/${S}/../x/1-a.pdf`)).toBe(false);
    expect(validB2CPath(S, "content", `b2c/other/1-a.pdf`)).toBe(false);
    expect(validB2CPath(S, "content", `b2c/${S}/1-run.exe`)).toBe(false);
  });
});
