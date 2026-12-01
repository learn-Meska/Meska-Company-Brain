import Link from "next/link";
import { setTrainerPhase } from "@/app/(app)/admin/actions";
import { Form, Submit } from "@/components/form";
import { initials } from "@/lib/format";
import { PHASES, phaseAround, phaseLabel, isPhase, SHADOW_SESSIONS, type Phase } from "@/lib/phase";
import type { TrainerProfile } from "@/lib/scoring";

export function PhaseBadge({ phase, alsoShadowing }: { phase: string; alsoShadowing?: boolean }) {
  return (
    <span className={`badge ${phase === "active" ? "bg-good-bg text-good" : "bg-ice text-royal-deep"}`}>
      {phaseLabel(phase)}
      {alsoShadowing && phase !== "shadowing" && phase !== "active" ? " + shadowing" : ""}
    </span>
  );
}

function PhaseButton({ id, from, to, children, className }: { id: string; from: Phase; to: Phase; children: React.ReactNode; className: string }) {
  return (
    <Form action={setTrainerPhase}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="phase" value={to} />
      <Submit className={className} pending="Moving…">{children}</Submit>
    </Form>
  );
}

// Admins and Training Excellence (te.trainers): where the trainer stands, and moving them along the line.
export function TrainerPhase({ t, shadowed }: { t: TrainerProfile; shadowed: { done: number; upcoming: number } }) {
  const phase: Phase = isPhase(t.phase) ? t.phase : "contracting";
  const at = PHASES.findIndex((p) => p.key === phase);
  const { prev, next } = phaseAround(phase);
  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="h2 flex items-center gap-2">Phase <PhaseBadge phase={phase} alsoShadowing={t.also_shadowing} /></h2>
        {(phase === "shadowing" || t.also_shadowing || shadowed.done + shadowed.upcoming > 0) && (
          <span className="text-sm text-muted">
            Shadowed <b className="text-ink">{shadowed.done}</b> of {SHADOW_SESSIONS} sessions{shadowed.upcoming ? ` · ${shadowed.upcoming} upcoming` : ""}
          </span>
        )}
      </div>
      <ol className="grid grid-cols-5 gap-1" aria-label="Onboarding phases">
        {PHASES.map((p, i) => (
          <li key={p.key} aria-current={i === at ? "step" : undefined} title={p.hint} className="text-center">
            <div className="flex items-center">
              <span className={`h-0.5 flex-1 ${i === 0 ? "bg-transparent" : i <= at ? "bg-ds-primary" : "bg-line"}`} />
              <span className={`h-4 w-4 flex-none rounded-full border-2 ${i < at ? "border-ds-primary bg-ds-primary" : i === at ? "border-ds-primary bg-white ring-4 ring-ds-primary/20" : "border-line bg-white"}`} />
              <span className={`h-0.5 flex-1 ${i === PHASES.length - 1 ? "bg-transparent" : i < at ? "bg-ds-primary" : "bg-line"}`} />
            </div>
            <div className={`mt-1.5 text-[11px] leading-tight sm:text-xs ${i === at ? "font-semibold text-ds-heading" : "text-muted"}`}>{p.label}</div>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">{PHASES[at].hint}</p>
      <div key={phase} className="flex flex-wrap items-start gap-2">
        {prev && <PhaseButton id={t.id} from={phase} to={prev} className="btn-quiet">← Back to {phaseLabel(prev)}</PhaseButton>}
        {next && <PhaseButton id={t.id} from={phase} to={next} className="btn">Move to {phaseLabel(next)} →</PhaseButton>}
        {/* Co-facilitating is optional, so Shadowing can go straight to Active; part-timers go from Upskilling to Active. */}
        {(phase === "upskilling" || phase === "shadowing") && <PhaseButton id={t.id} from={phase} to="active" className="btn">Move to Active →</PhaseButton>}
      </div>
      {phase === "active" && <p className="border-t border-line pt-3 text-sm text-muted">Can be assigned as a co-facilitator or a shadower.</p>}
      {phase !== "shadowing" && phase !== "active" && (
        <Form key={`${phase}${t.also_shadowing}`} action={setTrainerPhase} className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          <input type="hidden" name="id" value={t.id} />
          <input type="hidden" name="from" value={phase} />
          <input type="hidden" name="phase" value={phase} />
          <input type="hidden" name="also_shadowing" value={t.also_shadowing ? "off" : "on"} />
          <span className="text-sm text-muted">{t.also_shadowing ? `Also shadowing alongside ${phaseLabel(phase)}: can be assigned as a shadower.` : `Can shadow trainings alongside ${phaseLabel(phase)}?`}</span>
          <Submit className="btn-quiet btn-sm">{t.also_shadowing ? "Stop shadowing" : "Also shadowing"}</Submit>
        </Form>
      )}
    </section>
  );
}

// The onboarding line on the Trainers page: how many trainers are in each phase, and who. A phase filters the list.
export function PhaseLine({ trainers, picked }: { trainers: TrainerProfile[]; picked: string }) {
  return (
    <section className="overflow-x-auto rounded-2xl bg-navy p-5 text-white">
      <ol className="grid min-w-[760px] grid-cols-5" aria-label="Trainers in each phase">
        {PHASES.map((p) => {
          const here = trainers.filter((t) => t.phase === p.key);
          const alongside = p.key === "shadowing" ? trainers.filter((t) => t.also_shadowing && t.phase !== "shadowing") : [];
          const on = picked === p.key;
          return (
            <li key={p.key} className="border-t-2 border-white/80">
              <Link href={on ? "/trainers" : `/trainers?phase=${p.key}`} aria-current={on ? "true" : undefined} className={`block h-full px-3 pb-3 transition hover:bg-white/10 ${on ? "bg-white/15" : ""}`}>
                <span className={`-mt-[9px] block h-4 w-4 rounded-full border-2 border-white ${here.length ? "bg-white" : "bg-navy"}`} />
                <span className="mt-2 block text-sm font-semibold">{p.label}</span>
                <span className={`block text-2xl font-bold tabular-nums ${here.length + alongside.length ? "" : "text-white/35"}`}>{here.length + alongside.length}</span>
                <span className="block text-[11px] leading-snug text-[#CBD5E1]">{p.hint}</span>
                <span className="mt-2 flex flex-wrap gap-1.5">
                  {here.map((t) => (
                    <span key={t.id} title={t.full_name} className="grid h-8 w-8 place-items-center rounded-full bg-white text-[10px] font-bold text-navy">{initials(t.full_name)}</span>
                  ))}
                  {alongside.map((t) => (
                    <span key={t.id} title={`${t.full_name}: shadowing alongside ${phaseLabel(t.phase)}`} className="grid h-8 w-8 place-items-center rounded-full border-2 border-dashed border-white text-[10px] font-bold">{initials(t.full_name)}</span>
                  ))}
                </span>
                {alongside.length > 0 && <span className="mt-1.5 block text-[10.5px] text-[#CBD5E1]">Dashed: alongside their main phase</span>}
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
