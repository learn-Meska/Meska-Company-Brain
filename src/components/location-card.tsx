import { Form, Submit } from "@/components/form";

// Change only where a training day / B2C session happens: its location and its Zoom link
// ("Edit location & Zoom link", the Operations Coordinator; or "Edit trainings").
export function LocationCard({
  id,
  location,
  meetingLink,
  action,
  many,
  noun,
}: {
  id: string;
  location: string | null;
  meetingLink: string | null;
  action: (fd: FormData) => Promise<{ error: string } | { ok: string }>;
  many: boolean;
  noun: "day" | "session";
}) {
  return (
    <section className="card" id="location">
      <h2 className="h2 mb-1">Location & Zoom link</h2>
      <p className="mb-3 text-xs text-muted">Only where it happens changes; the date, time and people stay. The trainer and anyone supporting them are emailed.</p>
      <Form key={`${location}|${meetingLink}`} action={action} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="id" value={id} />
        <div>
          <label className="label">Location</label>
          <input name="location" defaultValue={location ?? ""} maxLength={300} className="input" placeholder="e.g. eSpaces, Tagamoa — or Online" />
        </div>
        <div>
          <label className="label">Zoom link <span className="font-normal text-muted">(online {noun}s)</span></label>
          <input name="meeting_link" type="url" defaultValue={meetingLink ?? ""} maxLength={500} className="input" placeholder="https://zoom.us/j/…" />
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          {many && (
            <select name="scope" defaultValue="one" className="input w-auto" aria-label="Which days">
              <option value="one">This {noun} only</option>
              <option value="all">Every upcoming {noun} of this {noun === "day" ? "training" : "cohort"}</option>
            </select>
          )}
          <Submit>Save location</Submit>
        </div>
      </Form>
    </section>
  );
}
