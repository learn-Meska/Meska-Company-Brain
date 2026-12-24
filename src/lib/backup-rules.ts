// Backup trainers (pure rules, tested in tests/backup.test.ts): up to two per B2B day or B2C session, in order.
// Any active trainer can be a backup, also one who is on another training then, or who shadows or co-facilitates this
// one. Only the day's own trainer can't. A backup holds no time and doesn't confirm.
export const MAX_BACKUPS = 2;
export type BackupCols = { backup_ids?: string[] | null };
export const backupIds = (b: BackupCols): string[] => [...(b.backup_ids ?? [])];

export type BackupDay = BackupCols & { id: string; date: string; trainer_id: string | null; status: string; done: boolean };
const LIVE = ["needs_trainer", "pending_approval", "awaiting_trainer", "confirmed"];
export const takesBackups = (d: BackupDay) => LIVE.includes(d.status);
// The days "every day of the training" means: live and still to come.
export const upcomingForBackups = (d: BackupDay, today: string) => takesBackups(d) && !d.done && d.date >= today;

export type BackupChange = { id: string; was: string[]; now: string[]; added: string[]; removed: string[] };
// What to save on each day. A day whose trainer was picked as a backup keeps the other one (listed in `skipped`).
export function backupChanges(days: BackupDay[], wanted: (string | null | undefined)[]) {
  const pick = [...new Set(wanted.filter((x): x is string => !!x))].slice(0, MAX_BACKUPS);
  const changes: BackupChange[] = [];
  const skipped: { id: string; trainer: string }[] = [];
  for (const d of days) {
    const was = backupIds(d);
    const now = pick.filter((x) => x !== d.trainer_id);
    if (now.length < pick.length) skipped.push({ id: d.id, trainer: d.trainer_id! });
    if (now.join() !== was.join()) changes.push({ id: d.id, was, now, added: now.filter((x) => !was.includes(x)), removed: was.filter((x) => !now.includes(x)) });
  }
  return { changes, skipped };
}
