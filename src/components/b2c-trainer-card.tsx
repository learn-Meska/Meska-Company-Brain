import { assignB2CTrainer } from "@/app/(app)/b2c/actions";
import { Form, Submit } from "@/components/form";
import type { SupportOption } from "@/components/support-card";

// Training Excellence (te.assign): pick, change or remove a B2C session's trainer, like the B2B assign box.
export function B2CTrainerCard({ id, current, options, past }: { id: string; current: { id: string; name: string } | null; options: SupportOption[]; past: boolean }) {
  const list = current && !options.some((o) => o.id === current.id) ? [{ id: current.id, full_name: current.name, note: "" }, ...options] : options;
  return (
    <section className={`card ${current ? "" : "border-2 border-[#F4A9C4]"}`} id="trainer">
      {!current && <div className="eyebrow">Needs a trainer</div>}
      <h2 className="h2 mb-1">{current ? "Trainer" : "Assign a trainer"}</h2>
      <p className="mb-3 text-xs text-muted">
        {past
          ? "This session already happened. A change here only updates the record. Nobody is emailed."
          : "Any active trainer. The new trainer is emailed to confirm; a trainer who is replaced is told."}
      </p>
      <Form key={current?.id ?? "none"} action={assignB2CTrainer} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={id} />
        <select name="trainer" defaultValue={current?.id ?? ""} className="input w-full sm:w-80" aria-label="Trainer">
          <option value="">No trainer</option>
          {list.map((o) => (
            <option key={o.id} value={o.id}>{o.full_name}{o.note ? ` — ${o.note}` : ""}</option>
          ))}
        </select>
        <Submit>{current ? "Save" : "Assign"}</Submit>
      </Form>
      <p className="mt-2 text-xs text-muted">A new upload of the B2C sheet sets the trainer from the file again. The co-facilitator and shadowers stay.</p>
    </section>
  );
}
