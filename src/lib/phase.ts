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

// Who may be picked as a shadower: trainers in the Shadowing phase, or shadowing alongside their main phase.
export const canShadow = (t: { active: boolean; phase: string; also_shadowing: boolean }) => t.active && (t.phase === "shadowing" || t.also_shadowing);
