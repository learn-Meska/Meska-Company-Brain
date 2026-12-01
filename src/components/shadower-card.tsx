import { setShadower } from "@/app/(app)/bookings/actions";
import { Form, Submit } from "@/components/form";

// Training Excellence (te.assign): choose, change or remove the optional shadower of one training day.
export function ShadowerCard({ bookingId, current, options }: { bookingId: string; current: { id: string; name: string } | null; options: { id: string; full_name: string; note: string }[] }) {
  const list = current && !options.some((o) => o.id === current.id) ? [{ id: current.id, full_name: current.name, note: "" }, ...options] : options;
  return (
    <section className="card">
      <h2 className="h2 mb-1">Shadower</h2>
      <p className="mb-3 text-xs text-muted">Optional. Trainers in the Shadowing phase who aren&apos;t booked at this time. They&apos;re emailed, and it shows on the calendar.</p>
      {list.length ? (
        <Form key={current?.id ?? "none"} action={setShadower} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="id" value={bookingId} />
          <label className="sr-only" htmlFor="shadower">Shadower</label>
          <select id="shadower" name="shadower_id" defaultValue={current?.id ?? ""} className="input w-full sm:w-72">
            <option value="">No shadower</option>
            {list.map((o) => (
              <option key={o.id} value={o.id}>{o.full_name}{o.note ? ` — ${o.note}` : ""}</option>
            ))}
          </select>
          <Submit>Save shadower</Submit>
        </Form>
      ) : (
        <p className="text-sm text-muted">No trainer who can shadow is free at this time.</p>
      )}
    </section>
  );
}
