import Link from "next/link";
import { FeatureRequestForm } from "@/components/feature-request-form";
import { FeatureStatus } from "@/components/feature-request-status";
import { PageHeader } from "@/components/page-header";
import { requireUser, ROLE_LABEL } from "@/lib/auth";
import { AREAS, KINDS } from "@/lib/feature-request";
import { managesFeatureRequests, myFeatureRequests } from "@/lib/feature-requests";
import { fmtDate, fmtDateTime } from "@/lib/format";

// Everyone with a login: send a request and follow their own. The managers see all of them on the dashboard.
export default async function FeatureRequestsPage() {
  const me = await requireUser();
  const [mine, manager] = await Promise.all([myFeatureRequests(me.id), managesFeatureRequests(me)]);
  const role = me.real_role === "admin" ? "admin" : me.role;
  return (
    <div className="space-y-5">
      <PageHeader
        kicker="The system"
        title="Feature requests"
        lead="Ask for something new on the system, or report a problem. You can follow the answer here, and you get a notification when it changes."
        actions={manager && <Link href="/feature-requests/dashboard" className="btn">All requests</Link>}
      />
      <FeatureRequestForm name={me.full_name} role={ROLE_LABEL[role]} area={role} />
      <section className="space-y-2">
        <h2 className="h2">Your requests</h2>
        {!mine.length && <p className="card text-sm text-muted">You haven&apos;t sent any yet.</p>}
        {mine.map((r) => (
          <Link key={r.id} href={`/feature-requests/${r.id}`} className="card flex flex-wrap items-center justify-between gap-3 transition hover:border-blue">
            <div className="min-w-0">
              <b className="break-words" dir="auto">{r.title}</b>
              <div className="text-xs text-muted">
                {KINDS[r.kind]} · {AREAS[r.area]} · Sent {fmtDateTime(r.created_at)}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {r.expected_on && <span className="text-xs text-muted">Expected {fmtDate(r.expected_on, { day: "numeric", month: "short", year: "numeric" })}</span>}
              <FeatureStatus status={r.status} />
            </div>
          </Link>
        ))}
      </section>
    </div>
  );
}
