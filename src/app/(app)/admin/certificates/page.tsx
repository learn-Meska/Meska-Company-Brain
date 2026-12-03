import { CertificatesOverview } from "@/components/certificates-overview";
import { Form, Submit } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { LEAD_DAYS, MAX_LINE, READY_DAYS, fillLine } from "@/lib/certificate";
import { certificateSettings, certificatesOverview, requireCertificateManager } from "@/lib/certificates";
import { todayISO } from "@/lib/format";
import { db } from "@/lib/supabase";
import { saveCertificateSettings } from "./actions";

// Certificate managers only: the certificates' default wording and who gets their emails.
export default async function CertificatesSettingsPage() {
  await requireCertificateManager();
  const today = todayISO();
  const [s, { data }, rows] = await Promise.all([certificateSettings(), db().from("app_users").select("id, full_name, email, roles").overlaps("roles", ["admin", "approver"]).order("full_name"), certificatesOverview(today)]);
  const people = (data ?? []) as { id: string; full_name: string; email: string }[];
  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Settings"
        title="Certificates"
        lead={`Every B2B training gets certificates of completion: one page per attendee, with the client's logo. They're emailed as a PDF as soon as the logo and the attendee list are in, from ${LEAD_DAYS} days before the last day, and must be ready ${READY_DAYS} days before it. Anything missing is emailed once a day. Each training can change its own wording in its Certificates box.`}
      />
      <CertificatesOverview rows={rows} today={today} />
      <section className="card space-y-4">
        <h2 className="h2">Settings</h2>
        <Form action={saveCertificateSettings} className="space-y-4">
          <div className="space-y-2">
            <h2 className="h2">Default wording under the name</h2>
            <input name="line1" className="input w-full" maxLength={MAX_LINE} defaultValue={s.line1} />
            <input name="line2" className="input w-full" maxLength={MAX_LINE} defaultValue={s.line2} />
            <p className="text-xs text-muted">
              Use <code>{"{days}"}</code> for the number of training days and <code>{"{date}"}</code> for the last day (as 06-12-2026). For example, 2 days ending 6 December reads:
            </p>
            <div className="rounded-lg bg-[#0B1A4A] px-4 py-3 text-center text-sm font-semibold text-white">
              <p>{fillLine(s.line1, 2, "2026-12-06")}</p>
              <p>{fillLine(s.line2, 2, "2026-12-06")}</p>
            </div>
          </div>
          <fieldset className="space-y-2">
            <legend className="h2">Who gets the certificate emails</legend>
            {people.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="recipients" value={p.id} defaultChecked={s.recipients.includes(p.id)} />
                {p.full_name} <span className="text-xs text-muted">{p.email}</span>
              </label>
            ))}
          </fieldset>
          <Submit>Save</Submit>
        </Form>
      </section>
    </div>
  );
}
