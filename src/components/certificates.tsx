import { CertificateLogo, CertificateNames, CertificateWording } from "@/components/certificate-fields";
import { LEAD_DAYS, READY_DAYS, missingParts, readyBy } from "@/lib/certificate";
import { logoImage, trainingCertificates } from "@/lib/certificates";
import { fmtDate, todayISO } from "@/lib/format";
import { hasUnprintable } from "@/lib/pdf-text";

// Certificates of completion for one training: what's in, what's missing, the wording and the PDF.
// Certificate managers only (settings.certificates.managers).
export async function CertificatesCard({ booking }: { booking: { id: string; deal_id: string | null; batch_id: string | null } }) {
  const t = await trainingCertificates(booking);
  if (!t || !t.lastDate) return null;
  const missing = missingParts({ live: true, days: t.days, lastDate: t.lastDate, names: t.names.length, hasLogo: !!t.logo });
  const due = readyBy(t.lastDate);
  const over = todayISO() > t.lastDate;
  const shown = t.logo ? await logoImage(t.logo.path).catch(() => null) : null;
  const unprintable = t.names.filter((n) => hasUnprintable(n));
  const sent = t.row?.ready_sent_at;
  return (
    <section className="card space-y-4" id="certificates">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="h2">Certificates</h2>
        {missing.length ? (
          <span className="badge bg-warn-bg text-warn">Missing {missing.join(" and ")}</span>
        ) : (
          <span className="badge bg-good-bg text-good">Ready</span>
        )}
      </div>
      <p className="text-sm text-muted">
        {t.days} day{t.days === 1 ? "" : "s"}, last day {fmtDate(t.lastDate, { weekday: "short", day: "numeric", month: "short" })}.{" "}
        {over
          ? "The training is over."
          : `Needed by ${fmtDate(due, { weekday: "short", day: "numeric", month: "short" })} (${READY_DAYS} days before the last day). They're emailed to you as soon as nothing is missing, from ${LEAD_DAYS} days before; anything missing is emailed once a day from then.`}
        {sent && ` Last emailed ${fmtDate(sent.slice(0, 10), { day: "numeric", month: "short" })}.`}
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <CertificateLogo bookingId={booking.id} logo={t.logo ? { name: t.logo.name, url: shown ? `/bookings/${booking.id}/certificate-logo?v=${encodeURIComponent(t.logo.path)}` : null, whitened: !!shown?.whitened } : null} />
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Attendees ({t.names.length})</h3>
          {t.namesFromDeal && <p className="text-xs text-muted">From the deal&apos;s participant list. Edit them here to use your own list on the certificates (the deal keeps its list).</p>}
          {t.dealId && t.hasOwnNames && <p className="text-xs text-muted">Your own list, used instead of the deal&apos;s participant list. Clear the box and save to go back to it.</p>}
          <CertificateNames bookingId={booking.id} names={t.names} allowEmpty={!!t.dealId && t.hasOwnNames} />
          {unprintable.length > 0 && (
            <p className="rounded-lg bg-warn-bg px-3 py-2 text-xs text-warn">
              {unprintable.length} name{unprintable.length === 1 ? " uses" : "s use"} letters the certificate font can&apos;t print (e.g. Arabic): {unprintable.slice(0, 3).join(", ")}. Write them in English letters.
            </p>
          )}
        </div>
      </div>

      <CertificateWording
        bookingId={booking.id}
        line1={t.ownLine1 ?? ""}
        line2={t.ownLine2 ?? ""}
        defaults={{ line1: t.settings.line1, line2: t.settings.line2 }}
        preview={{ line1: t.line1, line2: t.line2 }}
      />

      {t.names.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <a className="btn" href={`/bookings/${booking.id}/certificates`}>
            Download all ({t.names.length})
          </a>
          {t.newNames.length > 0 && (
            <a className="btn-ghost" href={`/bookings/${booking.id}/certificates?only=new`} title={t.newNames.join(", ")}>
              New names only ({t.newNames.length})
            </a>
          )}
          {!t.logo && <span className="text-xs text-muted">Without the client&apos;s logo until it&apos;s uploaded.</span>}
        </div>
      )}
    </section>
  );
}
