// The trainer onboarding line. Applicants join the system at Contracting (Applied, Screening and Interviewing
// happen before it). Pure rules, tested in tests/phase.test.ts.

export const PHASES = [
  { key: "contracting", label: "Contracting", hint: "Pay agreed. NDA, non-compete and client protection signed." },
  { key: "upskilling", label: "Upskilling", hint: "Omar's 4-day AI intensive, run in waves. Part-timers get a refresher." },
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

type Person = { active: boolean; phase: string; also_shadowing: boolean };
// Co-facilitator: anyone Active, or in the Co-facilitating phase.
export const canCofacilitate = (t: Person) => t.active && (t.phase === "active" || t.phase === "co_facilitating");
// Shadower: anyone Active or in the Shadowing phase, or shadowing alongside their main phase.
export const canShadow = (t: Person) => t.active && (t.phase === "active" || t.phase === "shadowing" || t.also_shadowing);

// The optional people on a training day besides its trainer.
export const SUPPORT_ROLES = ["cofacilitator", "shadower"] as const;
export type SupportRole = (typeof SUPPORT_ROLES)[number];
export const isSupportRole = (v: unknown): v is SupportRole => SUPPORT_ROLES.some((r) => r === v);
export const SUPPORT = {
  cofacilitator: {
    col: "cofacilitator_id",
    arg: "cofacilitatorId",
    label: "Co-facilitator",
    badge: "Co-facilitating",
    doing: "co-facilitating",
    verb: "co-facilitate",
    role: "you deliver part of it with the trainer.",
    who: "Trainers who are Active or in the Co-facilitating phase.",
    fits: canCofacilitate,
  },
  shadower: {
    col: "shadower_id",
    arg: "shadowerId",
    label: "Shadower",
    badge: "Shadowing",
    doing: "shadowing",
    verb: "shadow",
    role: "you attend with the trainer and don't deliver it.",
    who: "Trainers who are Active, in the Shadowing phase, or also shadowing.",
    fits: canShadow,
  },
} as const;
