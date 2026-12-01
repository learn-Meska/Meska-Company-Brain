import { setSupport } from "@/app/(app)/bookings/actions";
import { Form, Submit } from "@/components/form";
import { SUPPORT, SUPPORT_ROLES, type SupportRole } from "@/lib/phase";

export type SupportOption = { id: string; full_name: string; note: string };

// Training Excellence (te.assign): choose, change or remove the optional co-facilitator and shadower of one day.
export function SupportCard({ bookingId, roles }: { bookingId: string; roles: Record<SupportRole, { current: { id: string; name: string } | null; options: SupportOption[] }> }) {
  return (
    <section className="card">
      <h2 className="h2 mb-1">Co-facilitator and shadower</h2>
      <p className="mb-3 text-xs text-muted">Both optional. Only trainers who aren&apos;t booked at this time. They&apos;re emailed, and it shows on the calendar.</p>
      <div className="grid gap-4 md:grid-cols-2">
        {SUPPORT_ROLES.map((role) => {
          const { current, options } = roles[role];
          const { label, who } = SUPPORT[role];
          const list = current && !options.some((o) => o.id === current.id) ? [{ id: current.id, full_name: current.name, note: "" }, ...options] : options;
          return (
            <div key={role}>
              <label className="label" htmlFor={role}>{label}</label>
              {list.length ? (
                <Form key={current?.id ?? "none"} action={setSupport} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={bookingId} />
                  <input type="hidden" name="role" value={role} />
                  <select id={role} name="trainer" defaultValue={current?.id ?? ""} className="input w-full sm:w-60">
                    <option value="">No {label.toLowerCase()}</option>
                    {list.map((o) => (
                      <option key={o.id} value={o.id}>{o.full_name}{o.note ? ` — ${o.note}` : ""}</option>
                    ))}
                  </select>
                  <Submit>Save</Submit>
                </Form>
              ) : (
                <p className="text-sm text-muted">Nobody who can be the {label.toLowerCase()} is free at this time.</p>
              )}
              <p className="mt-1 text-xs text-muted">{who}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
