import Link from "next/link";
import { AskClient } from "@/components/ask-client";
import { CertificateCheck } from "@/components/certificate-check";
import { CERT_STAGES, CERT_STAGE_LABEL, type CertStage } from "@/lib/certificate";
import type { CertificateRow } from "@/lib/certificates";
import { fmtDate, fmtDateTime } from "@/lib/format";

const STYLE: Record<CertStage, string> = {
  late: "bg-bad-bg text-bad",
  missing: "bg-warn-bg text-warn",
  ready: "bg-ice text-royal-deep",
  emailed: "bg-good-bg text-good",
  not_sent: "bg-bad-bg text-bad",
};

const short = (d: string) => fmtDate(d, { day: "numeric", month: "short", year: "numeric" });

function missing(r: CertificateRow) {
  return [!r.hasLogo && "logo", !r.names && "attendees"].filter(Boolean).join(" + ");
}

// Shown as tiles; "not_sent" can't happen here, since only trainings that haven't ended are listed.
const TILES = CERT_STAGES.filter((s) => s !== "not_sent");

// One row per training (client) that needs certificates: what's in, what's missing, and what was emailed.
export function CertificatesOverview({ rows }: { rows: CertificateRow[] }) {
  const count = (s: CertStage) => rows.filter((r) => r.stage === s).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <div className="stat-hot rounded-xl p-3 text-white">
          <p className="text-2xl font-bold tabular-nums">{rows.length}</p>
          <p className="text-[10.5px] font-medium uppercase tracking-wider text-white/80">Upcoming trainings</p>
        </div>
        {TILES.map((s) => (
          <div key={s} className="rounded-xl border border-ice2 bg-ice p-3">
            <p className="text-2xl font-bold tabular-nums text-royal-deep">{count(s)}</p>
            <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#3B82F6]">{CERT_STAGE_LABEL[s]}</p>
          </div>
        ))}
      </div>

      <section className="card max-h-[75vh] overflow-auto p-0">
        <table className="table">
          <thead className="sticky top-0 z-10">
            <tr>
              <th>Client</th>
              <th>Days</th>
              <th>Last session</th>
              <th>Reminders from</th>
              <th>Ready by</th>
              <th>Logo</th>
              <th>Attendees</th>
              <th>Status</th>
              <th>PDF emailed</th>
              <th>Last reminder</th>
              <th>PDF</th>
              <th className="text-center">Printed</th>
              <th className="text-center">Delivered to trainer</th>
              <th>Ask client</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={14} className="text-center text-muted">No upcoming B2B trainings.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <Link href={`/dashboard/${r.bookingId}#certificates`} className="font-semibold text-royal-deep hover:underline">
                    {r.client}
                  </Link>
                  {r.client !== r.program && <p className="text-xs text-muted">{r.program}</p>}
                </td>
                <td className="tabular-nums">{r.days}</td>
                <td className="whitespace-nowrap">{short(r.lastDate)}</td>
                <td className="whitespace-nowrap">{short(r.remindFrom)}</td>
                <td className="whitespace-nowrap">{short(r.readyBy)}</td>
                <td>{r.hasLogo ? <span className="text-good">✓</span> : <span className="text-bad">✗</span>}</td>
                <td className="whitespace-nowrap">
                  {r.names ? (
                    <>
                      <span className="tabular-nums">{r.names}</span> <span className="text-xs text-muted">{r.namesFrom === "pasted" ? "pasted" : "from deal"}</span>
                      {r.newNames > 0 && <p className="text-xs text-good">+{r.newNames} new</p>}
                    </>
                  ) : (
                    <span className="text-bad">✗</span>
                  )}
                </td>
                <td>
                  <span className={`badge whitespace-nowrap ${STYLE[r.stage]}`}>{CERT_STAGE_LABEL[r.stage]}</span>
                  {missing(r) && r.stage !== "emailed" && <p className="mt-1 text-xs text-muted">Needs {missing(r)}</p>}
                </td>
                <td className="whitespace-nowrap text-xs">{r.emailedAt ? fmtDateTime(r.emailedAt) : <span className="text-muted">—</span>}</td>
                <td className="whitespace-nowrap text-xs">{r.lastReminder ? short(r.lastReminder) : <span className="text-muted">—</span>}</td>
                <td>
                  {r.names ? (
                    <div className="flex flex-col gap-1 text-xs font-semibold whitespace-nowrap">
                      <a href={`/bookings/${r.bookingId}/certificates`} className="text-royal hover:underline">
                        All ({r.names})
                      </a>
                      {r.newNames > 0 && (
                        <a href={`/bookings/${r.bookingId}/certificates?only=new`} className="text-royal hover:underline">
                          New only ({r.newNames})
                        </a>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
                <td>
                  <CertificateCheck bookingId={r.bookingId} field="printed" at={r.printedAt} label={`${r.client}: printed`} />
                </td>
                <td>
                  <CertificateCheck bookingId={r.bookingId} field="delivered" at={r.deliveredAt} label={`${r.client}: delivered to the trainer`} />
                </td>
                <td>
                  {r.requestedAt && (
                    <p className="mb-1 text-xs whitespace-nowrap text-muted" title={r.requestedTo ?? undefined}>
                      Asked {fmtDate(r.requestedAt.slice(0, 10), { day: "numeric", month: "short" })}
                    </p>
                  )}
                  {(!r.hasLogo || !r.names) && r.stage !== "emailed" ? (
                    <AskClient bookingId={r.bookingId} client={r.client} program={r.program} contactName={r.contactName} contactEmail={r.contactEmail} needNames={!r.names} needLogo={!r.hasLogo} requested={r.requestedAt} />
                  ) : (
                    !r.requestedAt && <span className="text-muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
