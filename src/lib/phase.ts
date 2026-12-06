// The trainer onboarding line. Applicants join the system at Contracting (Applied, Screening and Interviewing
// happen before it). Pure rules, tested in tests/phase.test.ts.

export const PHASES = [
  { key: "contracting", label: "Contracting", hint: "Pay agreed. NDA, non-compete and client protection signed." },
  { key: "upskilling", label: "Upskilling", hint: "4-day AI intensive, run in waves. Part-timers get a refresher." },
  { key: "shadowing", label: "Shadowing", hint: "3 sessions with a Meska trainer." },
  { key: "co_facilitating", label: "Co-facilitating", hint: "Optional." },
  { key: "active", label: "Active", hint: "Delivering as a Meska trainer." },
] as const;
export type Phase = (typeof PHASES)[number]["key"];

export const isPhase = (v: unknown): v is Phase => PHASES.some((p) => p.key === v);
export const phaseLabel = (p: string) => PHASES.find((x) => x.key === p)?.label ?? p;
export const SHADOW_SESSIONS = 3;

export function phaseAround(p: Phase): { prev: Phase | null; next: Phase | null } {
  const i = PHASES.findIndex((x) => x.key === p);
  return { prev: PHASES[i - 1]?.key ?? null, next: PHASES[i + 1]?.key ?? null };
}

type Person = { active: boolean; phase: string };
// Co-facilitator: anyone Active, or in the Co-facilitating phase.
export const canCofacilitate = (t: Person) => t.active && (t.phase === "active" || t.phase === "co_facilitating");
// Shadower: any active trainer, whatever their phase.
export const canShadow = (t: Person) => t.active;
// The most shadowers one day can have.
export const MAX_SHADOWERS = 10;

// The optional people on a training day besides its trainer: one co-facilitator, any number of shadowers.
export const SUPPORT_ROLES = ["cofacilitator", "shadower"] as const;
export type SupportRole = (typeof SUPPORT_ROLES)[number];
export const isSupportRole = (v: unknown): v is SupportRole => SUPPORT_ROLES.some((r) => r === v);
export const SUPPORT = {
  cofacilitator: {
    col: "cofacilitator_id",
    many: false,
    label: "Co-facilitator",
    badge: "Co-facilitating",
    doing: "co-facilitating",
    verb: "co-facilitate",
    role: "you deliver part of it with the trainer.",
    who: "Trainers who are Active or in the Co-facilitating phase.",
    fits: canCofacilitate,
  },
  shadower: {
    col: "shadower_ids",
    many: true,
    label: "Shadower",
    badge: "Shadowing",
    doing: "shadowing",
    verb: "shadow",
    role: "you attend with the trainer and don't deliver it.",
    who: "Any active trainer. A day can have several.",
    fits: canShadow,
  },
} as const;

// Who has the role on a day, as a list (the co-facilitator is a list of at most one), and the column value for a list.
export type SupportCols = { cofacilitator_id?: string | null; shadower_ids?: string[] | null };
export const supportIds = (b: SupportCols, role: SupportRole): string[] => (role === "shadower" ? [...(b.shadower_ids ?? [])] : b.cofacilitator_id ? [b.cofacilitator_id] : []);
export const supportCols = (role: SupportRole, ids: string[]): SupportCols => (role === "shadower" ? { shadower_ids: [...new Set(ids)] } : { cofacilitator_id: ids[0] ?? null });
// Everyone besides the trainer on the day.
export const helpers = (b: SupportCols) => SUPPORT_ROLES.flatMap((r) => supportIds(b, r));
