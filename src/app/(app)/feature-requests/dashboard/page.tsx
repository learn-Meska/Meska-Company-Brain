import Link from "next/link";
import { AutoSelect } from "@/components/auto-select";
import { FeatureStatus } from "@/components/feature-request-status";
import { PageHeader } from "@/components/page-header";
import { ROLE_LABEL, type Role } from "@/lib/auth";
import { AREAS, isLate, isOpen, KINDS, matches, STATUSES, type Filters, type Status } from "@/lib/feature-request";
import { allFeatureRequests, requireFeatureRequestManager } from "@/lib/feature-requests";
import { fmtDate, fmtDateTime, todayISO } from "@/lib/format";

const roleLabel = (r: string) => ROLE_LABEL[r as Role] ?? r;

// Managers only: every request, who sent it and where it stands.
export default async function FeatureRequestsDashboard({ searchParams }: PageProps<"/feature-requests/dashboard">) {
  await requireFeatureRequestManager();
  const sp = await searchParams;
  const get = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const f: Filters = { status: get("status"), role: get("role"), person: get("person"), kind: get("kind"), q: get("q") };
  const all = await allFeatureRequests();
  const rows = all.filter((r) => matches(r, f));
  const today = todayISO();
  const people = [...new Map(all.filter((r) => r.created_by).map((r) => [r.created_by!, r.created_by_name]))].sort((a, b) => a[1].localeCompare(b[1]));
  const roles = [...new Set(all.map((r) => r.created_by_role))];
  const same = new Map<string, number>();
  for (const r of all) if (r.merged_into) same.set(r.merged_into, (same.get(r.merged_into) ?? 0) + 1);
  // a tile keeps the other filters
  const href = (status: string) => {
    const p = new URLSearchParams(Object.entries({ ...f, status }).filter(([, v]) => v));
    return `/feature-requests/dashboard${p.size ? `?${p}` : ""}`;
  };
  const tiles: [string, string, number][] = [
    ["", "Open", all.filter((r) => isOpen(r.status)).length],
    ...(Object.keys(STATUSES) as Status[]).filter((s) => s !== "merged").map((s): [string, string, number] => [s, STATUSES[s], all.filter((r) => r.status === s).length]),
    ["all", "All", all.length],
  ];
  return (
    <div className="space-y-5">
      <PageHeader
        kicker="The system"
        title="Feature requests"
        lead="Everything people asked for, from newest to oldest. Open one to reply, set its status or say when to expect it."
        actions={<Link href="/feature-requests" className="btn">+ New request</Link>}
      />
      <nav aria-label="Status" className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map(([s, label, n]) => (
          <Link key={s} href={href(s)} aria-current={f.status === s ? "true" : undefined} className={`rounded-2xl border px-4 py-3 transition ${f.status === s ? "border-blue bg-ice2" : "border-line bg-surface hover:border-blue"}`}>
            <div className="text-xl font-semibold text-ink">{n}</div>
            <div className="text-xs text-muted">{label}</div>
          </Link>
        ))}
      </nav>
      <form className="flex flex-wrap items-center gap-2">
        {f.status && <input type="hidden" name="status" value={f.status} />}
        <AutoSelect name="role" aria-label="Role" defaultValue={f.role} className="input w-auto">
          <option value="">Every role</option>
          {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </AutoSelect>
        <AutoSelect name="person" aria-label="Person" defaultValue={f.person} className="input w-auto">
          <option value="">Everyone</option>
          {people.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </AutoSelect>
        <AutoSelect name="kind" aria-label="Type" defaultValue={f.kind} className="input w-auto">
          <option value="">Features and problems</option>
          {Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </AutoSelect>
        <input name="q" type="search" aria-label="Search" defaultValue={f.q} placeholder="Search" className="input w-44" />
        <button className="btn">Search</button>
        {(f.role || f.person || f.kind || f.q) && <Link href={f.status ? `/feature-requests/dashboard?status=${encodeURIComponent(f.status)}` : "/feature-requests/dashboard"} className="text-sm text-blue hover:underline">Clear</Link>}
      </form>
      <section className="card overflow-x-auto p-0">
        {rows.length ? (
          <table className="table min-w-[760px]">
            <thead>
              <tr><th>Request</th><th>From</th><th>Related to</th><th>Sent</th><th>Expected</th><th>Status</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="max-w-sm">
                    <Link href={`/feature-requests/${r.id}`} className="font-semibold break-words text-blue hover:underline" dir="auto">{r.title}</Link>
                    <div className="text-xs text-muted">
                      {r.kind === "problem" ? <span className="font-semibold text-bad">{KINDS.problem}</span> : KINDS[r.kind]}
                      {same.has(r.id) && ` · asked by ${same.get(r.id)! + 1}`}
                    </div>
                  </td>
                  <td>{r.created_by_name}<div className="text-xs text-muted">{roleLabel(r.created_by_role)}</div></td>
                  <td>{AREAS[r.area]}</td>
                  <td className="whitespace-nowrap text-xs">{fmtDateTime(r.created_at)}</td>
                  <td className="whitespace-nowrap text-xs">
                    {r.expected_on ? fmtDate(r.expected_on, { day: "numeric", month: "short", year: "numeric" }) : "—"}
                    {isLate(r, today) && <div className="font-semibold text-bad">Late</div>}
                  </td>
                  <td><FeatureStatus status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="p-5 text-sm text-muted">{all.length ? "No requests match these filters." : "No requests yet."}</p>
        )}
      </section>
    </div>
  );
}
