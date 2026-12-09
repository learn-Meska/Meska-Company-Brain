import { MAX_SHADOWERS, SUPPORT, SUPPORT_ROLES, type SupportCols, type SupportRole } from "./phase";

// Assigning people to a B2C session from its ticket (pure rules, no database): the trainer, the optional
// co-facilitator and shadowers. Same rules as a B2B training day.

export type B2CPeople = SupportCols & { trainer_id: string | null; status: string; date: string };

export const b2cSupportOf = (s: SupportCols, role: SupportRole): string[] =>
  role === "shadower" ? [...(s.shadower_ids ?? [])] : s.cofacilitator_id ? [s.cofacilitator_id] : [];
export const b2cHelpers = (s: SupportCols) => SUPPORT_ROLES.flatMap((r) => b2cSupportOf(s, r));
export const b2cSupportCols = (role: SupportRole, ids: string[]): SupportCols =>
  role === "shadower" ? { shadower_ids: [...new Set(ids)] } : { cofacilitator_id: ids[0] ?? null };

// The new trainer of a session: the status and confirmation columns to save, or why it can't change.
// An upcoming session waits for the new trainer to confirm (they're emailed); a past one is put on record as confirmed.
export function b2cTrainerChange(s: B2CPeople, trainerId: string | null, today: string) {
  if (s.status === "cancelled") return { error: "This session was cancelled." } as const;
  if (trainerId === s.trainer_id) return { same: true } as const;
  if (trainerId && b2cHelpers(s).includes(trainerId)) return { error: "That trainer already has another role on this session. Remove them from it first." } as const;
  const past = s.date < today;
  return {
    cols: {
      trainer_id: trainerId,
      status: !trainerId ? "needs_trainer" : past ? "confirmed" : "awaiting_trainer",
      trainer_asked_at: past && trainerId ? new Date().toISOString() : null,
      trainer_responded_at: null,
      trainer_comment: null,
    },
    past,
  } as const;
}

// Adding, removing or setting a co-facilitator or shadower: who is on the role afterwards, or why it can't change.
export function b2cSupportChange(s: B2CPeople, role: SupportRole, op: "set" | "add" | "remove", who: string | null) {
  if (s.status === "cancelled") return { error: `The ${SUPPORT[role].label.toLowerCase()} can't change on a cancelled session.` } as const;
  if (op !== "set" && (!who || !SUPPORT[role].many)) return { error: "Choose the person again." } as const;
  const was = b2cSupportOf(s, role);
  const now = op === "add" ? [...new Set([...was, who!])] : op === "remove" ? was.filter((x) => x !== who) : who ? [who] : [];
  const added = now.filter((x) => !was.includes(x));
  const removed = was.filter((x) => !now.includes(x));
  if (now.length > MAX_SHADOWERS) return { error: `A session can have up to ${MAX_SHADOWERS} ${SUPPORT[role].label.toLowerCase()}s.` } as const;
  const others = [s.trainer_id, ...SUPPORT_ROLES.filter((x) => x !== role).flatMap((x) => b2cSupportOf(s, x))];
  if (added.some((a) => others.includes(a))) return { error: "One person can't have two roles on the same session." } as const;
  return { was, now, added, removed } as const;
}
