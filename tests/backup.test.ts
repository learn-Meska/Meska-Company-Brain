import { describe, expect, it } from "vitest";
import { backupChanges, upcomingForBackups, type BackupDay } from "@/lib/backup-rules";

const day = (id: string, o: Partial<BackupDay> = {}): BackupDay => ({ id, date: "2027-01-05", trainer_id: "main", status: "confirmed", done: false, backup_ids: [], ...o });

describe("setting the backup trainers", () => {
  it("keeps the order and says who was added and removed", () => {
    expect(backupChanges([day("a", { backup_ids: ["x", "y"] })], ["y", "z"]).changes).toEqual([{ id: "a", was: ["x", "y"], now: ["y", "z"], added: ["z"], removed: ["x"] }]);
  });
  it("leaves alone a day that already has them", () => {
    expect(backupChanges([day("a", { backup_ids: ["x"] })], ["x", null]).changes).toEqual([]);
  });
  it("swapping the two saves without calling it an addition", () => {
    const [c] = backupChanges([day("a", { backup_ids: ["x", "y"] })], ["y", "x"]).changes;
    expect([c.now, c.added, c.removed]).toEqual([["y", "x"], [], []]);
  });
  it("clears them", () => expect(backupChanges([day("a", { backup_ids: ["x"] })], [null, ""]).changes[0].now).toEqual([]));
  it("a day's own trainer is never its backup; the other one still is", () => {
    const r = backupChanges([day("a"), day("b", { trainer_id: "other" })], ["main", "x"]);
    expect(r.changes.map((c) => c.now)).toEqual([["x"], ["main", "x"]]);
    expect(r.skipped).toEqual([{ id: "a", trainer: "main" }]);
  });
  it("only one of a name picked twice counts", () => expect(backupChanges([day("a")], ["x", "x"]).changes[0].now).toEqual(["x"]));
});

describe("every day of the training", () => {
  it("means live days still to come", () => {
    const up = (o: Partial<BackupDay>) => upcomingForBackups(day("a", o), "2027-01-05");
    expect(up({})).toBe(true);
    expect(up({ trainer_id: null, status: "needs_trainer" })).toBe(true);
    expect(up({ date: "2027-01-04" })).toBe(false);
    expect(up({ status: "cancelled" })).toBe(false);
    expect(up({ done: true })).toBe(false);
  });
});
