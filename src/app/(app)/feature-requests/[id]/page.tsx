import Link from "next/link";
import { notFound } from "next/navigation";
import { FeatureStatus } from "@/components/feature-request-status";
import { Form, Submit } from "@/components/form";
import { requireUser, ROLE_LABEL, type Role } from "@/lib/auth";
import { AREAS, isLate, KINDS, MAX_TEXT, PICKABLE, STATUSES } from "@/lib/feature-request";
import { allFeatureRequests, featureRequest, featureUpdates, followed, imageLinks, managesFeatureRequests } from "@/lib/feature-requests";
import { fmtDate, fmtDateTime, todayISO } from "@/lib/format";
import { answerFeatureRequest, mergeFeatureRequest, replyToFeatureRequest } from "../actions";

const day = (d: string | null) => (d ? fmtDate(d, { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "no date");

// One request with its history: the person who sent it, and the managers.
export default async function FeatureRequestPage({ params }: PageProps<"/feature-requests/[id]">) {
  const me = await requireUser();
  const [raw, manager] = await Promise.all([featureRequest((await params).id), managesFeatureRequests(me)]);
  if (!raw || !(manager || raw.created_by === me.id)) notFound();
  // the sender sees where the request it was merged into stands; a manager sees that it was merged
  const r = manager ? raw : await followed(raw);
  const [updates, images, all] = await Promise.all([featureUpdates(r.id), imageLinks(r.images), manager ? allFeatureRequests() : []]);
  const main = all.find((x) => x.id === raw.merged_into);
  const same = all.filter((x) => x.merged_into === raw.id);
  const today = todayISO();
  return (
    <div className="space-y-5">
      <Link href={manager ? "/feature-requests/dashboard" : "/feature-requests"} className="text-sm text-blue hover:underline">
        ← {manager ? "All requests" : "Your requests"}
      </Link>
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold break-words text-ink" dir="auto">{r.title}</h1>
            <p className="text-sm text-muted">
              {KINDS[r.kind]} · {AREAS[r.area]} · {r.created_by_name} ({ROLE_LABEL[r.created_by_role as Role] ?? r.created_by_role}) · {fmtDateTime(r.created_at)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {r.expected_on && <span className={`text-sm ${isLate(r, today) ? "font-semibold text-bad" : "text-muted"}`}>Expected {day(r.expected_on)}</span>}
            <FeatureStatus status={r.status} />
          </div>
        </div>
        {raw.merged_into && (
          <p className="callout text-sm">
            {main ? <>Merged into <Link href={`/feature-requests/${main.id}`} className="font-semibold text-blue hover:underline">{main.title}</Link>, which is {STATUSES[main.status].toLowerCase()}.</> : "Someone already asked for the same thing, so this request follows theirs."}
          </p>
        )}
        <p className="text-sm break-words whitespace-pre-wrap" dir="auto">{r.description}</p>
        {images.length > 0 && (
          <div className="flex flex-wrap gap-3">
            {images.map((src, i) => (
              <a key={src} href={src} target="_blank" rel="noopener" className="block overflow-hidden rounded-xl border border-line hover:border-blue">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={`Screenshot ${i + 1}`} className="h-36 w-auto max-w-full object-cover" />
              </a>
            ))}
          </div>
        )}
        {same.length > 0 && (
          <p className="text-sm text-muted">
            Also asked by:{" "}
            {same.map((x, i) => (
              <span key={x.id}>{i > 0 && ", "}<Link href={`/feature-requests/${x.id}`} className="text-blue hover:underline">{x.created_by_name}</Link></span>
            ))}
          </p>
        )}
      </section>

      <section className="card space-y-3">
        <h2 className="h2">Replies and changes</h2>
        {!updates.length && <p className="text-sm text-muted">No answer yet.</p>}
        <ol className="space-y-3">
          {updates.map((u) => (
            <li key={u.id} className={`rounded-xl border px-4 py-3 text-sm ${u.by_manager ? "border-ice2 bg-[#F5F7FC]" : "border-line"}`}>
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted"><b className="text-ink">{u.author_name}</b><span>{fmtDateTime(u.created_at)}</span></div>
              {u.status_to && <p className="mt-1">Status: {STATUSES[u.status_from ?? "new"]} → <b>{STATUSES[u.status_to]}</b></p>}
              {u.expected_from !== u.expected_to && <p className="mt-1">Expected: {day(u.expected_from)} → <b>{day(u.expected_to)}</b></p>}
              {u.message && <p className="mt-1 break-words whitespace-pre-wrap" dir="auto">{u.message}</p>}
            </li>
          ))}
        </ol>
        {!manager && (
          <Form action={replyToFeatureRequest} reset className="space-y-2">
            <input type="hidden" name="id" value={r.id} />
            <textarea name="message" aria-label="Your reply" className="input" rows={2} maxLength={MAX_TEXT} required placeholder="Add a detail or a reply" dir="auto" />
            <Submit pending="Sending…">Send reply</Submit>
          </Form>
        )}
      </section>

      {manager && (
        <section className="grid gap-5 lg:grid-cols-[2fr_1fr]">
          <Form key={`${raw.status}-${raw.expected_on}-${updates.length}`} action={answerFeatureRequest} className="card space-y-4">
            <h2 className="h2">{raw.status === "merged" ? "Bring it back as its own request" : "Answer"}</h2>
            <input type="hidden" name="id" value={raw.id} />
            <input type="hidden" name="was" value={raw.status} />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="label">Status</span>
                <select name="status" className="input" defaultValue={raw.status === "merged" ? "new" : raw.status}>
                  {PICKABLE.map((s) => <option key={s} value={s}>{STATUSES[s]}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="label">Expected on (optional)</span>
                <input name="expected_on" type="date" className="input" defaultValue={raw.expected_on ?? ""} />
              </label>
            </div>
            <label className="block">
              <span className="label">Reply (needed when you decline)</span>
              <textarea name="message" className="input" rows={3} maxLength={MAX_TEXT} dir="auto" />
            </label>
            <Submit>Save and tell {raw.created_by_name.split(" ")[0]}</Submit>
          </Form>
          {raw.status !== "merged" && all.some((x) => x.id !== raw.id && x.status !== "merged") && (
            <Form action={mergeFeatureRequest} className="card space-y-4">
              <h2 className="h2">Same as another request?</h2>
              <input type="hidden" name="id" value={raw.id} />
              <label className="block">
                <span className="label">Merge it into</span>
                <select name="into" className="input" required defaultValue="">
                  <option value="" disabled>Choose a request</option>
                  {all.filter((x) => x.id !== raw.id && x.status !== "merged").map((x) => <option key={x.id} value={x.id}>{x.title} ({x.created_by_name})</option>)}
                </select>
              </label>
              <p className="text-xs text-muted">This person then hears about the other request&apos;s status and date.</p>
              <Submit className="btn-quiet">Merge</Submit>
            </Form>
          )}
        </section>
      )}
    </div>
  );
}
