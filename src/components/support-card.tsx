import { setSupport } from "@/app/(app)/bookings/actions";
import { Form, Submit } from "@/components/form";
import { SUPPORT, type SupportRole } from "@/lib/phase";

export type SupportOption = { id: string; full_name: string; note: string };
type Role = { current: { id: string; name: string }[]; options: SupportOption[] };

const Options = ({ list }: { list: SupportOption[] }) =>
  list.map((o) => (
    <option key={o.id} value={o.id}>{o.full_name}{o.note ? ` — ${o.note}` : ""}</option>
  ));

// Training Excellence (te.assign): choose, change or remove the optional co-facilitator of one day, and add or
// remove its shadowers. `embedded` shows it inside the Edit training box instead of as its own card.
// `action` and `noun` let a B2C session use the same card (setB2CSupport, "session").
export function SupportCard({
  bookingId,
  roles,
  past = false,
  embedded = false,
  action = setSupport,
  noun = "day",
}: {
  bookingId: string;
  roles: Record<SupportRole, Role>;
  past?: boolean;
  embedded?: boolean;
  action?: typeof setSupport;
  noun?: "day" | "session";
}) {
  const co = roles.cofacilitator;
  const coNow = co.current[0] ?? null;
  const coList = coNow && !co.options.some((o) => o.id === coNow.id) ? [{ id: coNow.id, full_name: coNow.name, note: "" }, ...co.options] : co.options;
  const sh = roles.shadower;
  return (
    <section className={embedded ? "mt-5 border-t border-line pt-4" : "card"} id="support">
      {embedded ? <h3 className="mb-1 font-semibold text-ds-heading">Co-facilitator and shadowers</h3> : <h2 className="h2 mb-1">Co-facilitator and shadowers</h2>}
      <p className="mb-3 text-xs text-muted">
        {past
          ? `This ${noun} already happened. Changes here only update the record (calendar, trainer profiles, shadowing count). Nobody is emailed.`
          : "Both optional. Any active trainer, even one already on another training at this time. They're emailed, and it shows on the calendar."}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="label" htmlFor="cofacilitator">{SUPPORT.cofacilitator.label}</label>
          {coList.length ? (
            <Form key={coNow?.id ?? "none"} action={action} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="id" value={bookingId} />
              <input type="hidden" name="role" value="cofacilitator" />
              <select id="cofacilitator" name="trainer" defaultValue={coNow?.id ?? ""} className="input w-full sm:w-60">
                <option value="">No co-facilitator</option>
                <Options list={coList} />
              </select>
              <Submit>Save</Submit>
            </Form>
          ) : (
            <p className="text-sm text-muted">Nobody who can be the co-facilitator is free at this time.</p>
          )}
          <p className="mt-1 text-xs text-muted">{SUPPORT.cofacilitator.who}</p>
        </div>

        <div>
          <label className="label" htmlFor="shadower">Shadowers</label>
          {sh.current.length > 0 && (
            <ul className="mb-2 space-y-1">
              {sh.current.map((s) => (
                <li key={s.id}>
                  <Form action={action} className="flex items-center gap-2 text-sm">
                    <input type="hidden" name="id" value={bookingId} />
                    <input type="hidden" name="role" value="shadower" />
                    <input type="hidden" name="op" value="remove" />
                    <input type="hidden" name="trainer" value={s.id} />
                    <span className="font-medium text-ds-heading">{s.name}</span>
                    <Submit className="text-xs text-bad hover:underline" pending="Removing…">Remove</Submit>
                  </Form>
                </li>
              ))}
            </ul>
          )}
          {sh.options.length ? (
            <Form key={sh.current.map((s) => s.id).join(",") || "none"} action={action} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="id" value={bookingId} />
              <input type="hidden" name="role" value="shadower" />
              <input type="hidden" name="op" value="add" />
              <select id="shadower" name="trainer" defaultValue="" required className="input w-full sm:w-60">
                <option value="" disabled>{sh.current.length ? "Add another shadower…" : "Add a shadower…"}</option>
                <Options list={sh.options} />
              </select>
              <Submit pending="Adding…">Add</Submit>
            </Form>
          ) : (
            <p className="text-sm text-muted">{sh.current.length ? "Nobody else is free at this time." : "Nobody is free at this time."}</p>
          )}
          <p className="mt-1 text-xs text-muted">{SUPPORT.shadower.who}</p>
        </div>
      </div>
    </section>
  );
}
