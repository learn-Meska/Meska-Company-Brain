import { setTrainerTier } from "@/app/(app)/admin/actions";
import { Form, Submit } from "@/components/form";
import { TierBadge } from "@/components/profile";
import type { Tier, TrainerProfile } from "@/lib/scoring";

// Admins and Training Excellence (te.trainers): choose the trainer's tier, or let it follow the score again.
export function TrainerTier({ t, tiers }: { t: TrainerProfile; tiers: Tier[] }) {
  return (
    <section className="card flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 className="h2 flex items-center gap-2">Tier <TierBadge tier={t.tier} /></h2>
        <p className="text-sm text-muted">
          {t.tier_override
            ? `Chosen by hand. By the score (${t.total}) it would be ${t.calculated_tier?.name ?? "no tier"}.`
            : `Follows the total score (${t.total}). Choose a tier to set it by hand; the score doesn't change.`}
        </p>
      </div>
      <Form key={t.tier_override ?? "auto"} action={setTrainerTier} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={t.id} />
        <label className="sr-only" htmlFor="tier">Tier of {t.full_name}</label>
        <select id="tier" name="tier" defaultValue={t.tier_override ?? ""} className="input w-auto py-1.5">
          <option value="">Follow the score{t.calculated_tier ? ` (${t.calculated_tier.name})` : ""}</option>
          {tiers.map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </select>
        <Submit>Save tier</Submit>
      </Form>
    </section>
  );
}
