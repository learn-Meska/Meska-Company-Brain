import Link from "next/link";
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

// One row per training (client) that needs certificates: what's in, what's missing, and what was emailed.
export function CertificatesOverview({ rows, today }: { rows: CertificateRow[]; today: string }) {
  const count = (s: CertStage) => rows.filter((r) => r.stage === s).length;
  const upcoming = rows.filter((r) => r.lastDate >= today);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <div className="stat-hot rounded-xl p-3 text-white">
          <p className="text-2xl font-bold tabular-nums">{upcoming.length}</p>
          <p className="text-[10.5px] font-medium uppercase tracking-wider text-white/80">Upcoming trainings</p>
        </div>
        {CERT_STAGES.map((s) => (
          <div key={s} className="rounded-xl border border-ice2 bg-ice p-3">
            <p className="text-2xl font-bold tabular-nums text-royal-deep">{count(s)}</p>
            <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#3B82F6]">{CERT_STAGE_LABEL[s]}</p>
          </div>
        ))}
      </div>

      <section className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Client</th>
              <th>Days</th>
              <th>Last session</th>
              <th>Ready by</th>
              <th>Logo</th>
              <th>Attendees</th>
              <th>Status</th>
              <th>PDF emailed</th>
              <th>Last reminder</th>
              <th>PDF</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="text-center text-muted">No B2B trainings in the last 30 days or coming up.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.key} className={r.lastDate < today ? "opacity-70" : undefined}>
                <td>
                  <Link href={`/dashboard/${r.bookingId}#certificates`} className="font-semibold text-royal-deep hover:underline">
                    {r.client}
                  </Link>
                  {r.client !== r.program && <p className="text-xs text-muted">{r.program}</p>}
                </td>
                <td className="tabular-nums">{r.days}</td>
                <td className="whitespace-nowrap">{short(r.lastDate)}</td>
                <td className="whitespace-nowrap">{short(r.readyBy)}</td>
                <td>{r.hasLogo ? <span className="text-good">✓</span> : <span className="text-bad">✗</span>}</td>
                <td className="whitespace-nowrap">
                  {r.names ? (
                    <>
                      <span className="tabular-nums">{r.names}</span> <span className="text-xs text-muted">{r.namesFrom === "pasted" ? "pasted" : "from deal"}</span>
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
                    <a href={`/bookings/${r.bookingId}/certificates`} className="text-xs font-semibold text-royal hover:underline">
                      Download
                    </a>
                  ) : (
                    <span className="text-muted">—</span>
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
