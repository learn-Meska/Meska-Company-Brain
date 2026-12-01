import { reopenTraining } from "@/app/(app)/bookings/actions";
import { ActionCard } from "@/components/action-card";
import { Form, Submit } from "@/components/form";
import { PenIcon } from "@/components/icons";
import { REOPEN_MAX } from "@/lib/delivery";

// Company admins only: reopen delivered days so the trainer can edit the delivery report. `days` are the delivered days.
export function ReopenTraining({ id, days }: { id: string; days: { id: string; label: string }[] }) {
  return (
    <ActionCard icon={<PenIcon size={18} />} title="Reopen delivered training" lead="Let the trainer edit the delivery report again.">
      <p className="text-xs leading-relaxed text-ds-text">
        The day is no longer marked as delivered until the trainer sends the report again. The report, files and participant feedback stay. The trainer and the team are told.
      </p>
      <Form action={reopenTraining} className="space-y-2" reset>
        <input type="hidden" name="id" value={id} />
        {days.length > 1 ? (
          <select name="day" aria-label="Day to reopen" className="input" defaultValue={days[0].id}>
            {days.map((d) => (
              <option key={d.id} value={d.id}>{d.label}</option>
            ))}
            <option value="all">All {days.length} delivered days</option>
          </select>
        ) : (
          <input type="hidden" name="day" value={days[0].id} />
        )}
        <textarea name="reason" rows={3} required maxLength={REOPEN_MAX} className="input" placeholder="What should the trainer change? e.g. The attendance doesn't match the sign-in sheet." />
        <Submit className="ds-btn ds-btn-primary" pending="Reopening…">Reopen{days.length === 1 ? ` ${days[0].label.split(" · ")[0]}` : ""}</Submit>
      </Form>
    </ActionCard>
  );
}
