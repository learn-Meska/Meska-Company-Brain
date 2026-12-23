"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Form, Submit } from "@/components/form";
import { cancelClientEmail, draftClientEmail, submitClientEmail, tickClientEmail } from "@/app/(app)/admin/client-confirmations/actions";
import { MAX_BODY, MAX_SUBJECT, clientEmailHtml } from "@/lib/certificate";
import { KIND_LABEL, STAGE_LABEL, firstName, type ClientEmailKind, type Stage } from "@/lib/client-email";
import { fmtDate, fmtDateTime } from "@/lib/format";

type Side = {
  stage: Stage;
  missing: string[];
  mail: { subject: string; body: string; heading: string };
  autoOn: string | null; // the day it goes out if confirmed now; null: at once
  sendOn: string | null;
  sentAt: string | null;
  sentTo: string | null;
  byHand: boolean;
};
export type ConfirmationRow = {
  key: string;
  bookingId: string;
  client: string;
  program: string;
  contactName: string;
  contactEmail: string;
  growthName: string | null; // the Growth member in CC
  dates: string[];
  openDays: number;
  unanswered: number; // days the assigned trainer hasn't answered: a warning only
  sendBy: string;
  signature: string;
  confirmation: Side;
  reminder: Side;
};

const STYLE: Record<Stage, string> = {
  waiting: "bg-warn-bg text-warn",
  missing: "bg-warn-bg text-warn",
  ready: "bg-ice text-royal-deep",
  late: "bg-bad-bg text-bad",
  scheduled: "bg-ice2 text-royal-deep",
  sent: "bg-good-bg text-good",
  changed: "bg-bad-bg text-bad",
  later: "bg-surface2 text-muted",
  skipped: "bg-surface2 text-muted",
};
const short = (d: string) => fmtDate(d, { weekday: "short", day: "numeric", month: "short" });

const TILES: [string, (r: ConfirmationRow) => boolean][] = [
  ["Ready for your OK", (r) => r.confirmation.stage === "ready" || r.reminder.stage === "ready"],
  ["Late or changed", (r) => r.confirmation.stage === "late" || r.confirmation.stage === "changed"],
  ["Waiting or missing info", (r) => ["waiting", "missing"].includes(r.confirmation.stage) || r.reminder.stage === "missing"],
  ["Dates sent", (r) => r.confirmation.stage === "sent"],
];

export function ClientConfirmations({ rows, open }: { rows: ConfirmationRow[]; open: { bookingId: string; kind: ClientEmailKind } | null }) {
  const [win, setWin] = useState(open);
  const row = win && rows.find((r) => r.bookingId === win.bookingId);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <div className="stat-hot rounded-xl p-3 text-white">
          <p className="text-2xl font-bold tabular-nums">{rows.length}</p>
          <p className="text-[10.5px] font-medium uppercase tracking-wider text-white/80">Trainings</p>
        </div>
        {TILES.map(([label, is]) => (
          <div key={label} className="rounded-xl border border-ice2 bg-ice p-3">
            <p className="text-2xl font-bold tabular-nums text-royal-deep">{rows.filter(is).length}</p>
            <p className="text-[10.5px] font-medium uppercase tracking-wider text-[#3B82F6]">{label}</p>
          </div>
        ))}
      </div>
      <section className="card max-h-[75vh] overflow-auto p-0">
        <table className="table">
          <thead className="sticky top-0 z-10">
            <tr>
              <th>Client</th>
              <th>Training days</th>
              <th>Contact</th>
              <th>Send dates by</th>
              <th>Dates confirmation</th>
              <th className="text-center">Dates sent</th>
              <th>Day-before reminder</th>
              <th className="text-center">Reminder sent</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="text-center text-muted">No upcoming B2B trainings.</td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <Link href={`/dashboard/${r.bookingId}`} className="font-semibold text-royal-deep hover:underline">
                    {r.client}
                  </Link>
                  {r.client !== r.program && <p className="text-xs text-muted">{r.program}</p>}
                </td>
                <td className="whitespace-nowrap">
                  {short(r.dates[0])}
                  {r.dates.length > 1 && ` – ${short(r.dates[r.dates.length - 1])}`}
                  <p className="text-xs text-muted">
                    {r.dates.length} day{r.dates.length === 1 ? "" : "s"}
                    {r.openDays > 0 && <span className="text-warn"> · {r.openDays} not confirmed</span>}
                  </p>
                </td>
                <td>
                  {r.contactEmail ? (
                    <>
                      {r.contactName}
                      <p className="text-xs text-muted">{r.contactEmail}</p>
                    </>
                  ) : (
                    <span className="text-bad">Not added</span>
                  )}
                </td>
                <td className="whitespace-nowrap">{short(r.sendBy)}</td>
                {(["confirmation", "reminder"] as const).map((kind) => (
                  <Cells key={kind} row={r} kind={kind} onOpen={() => setWin({ bookingId: r.bookingId, kind })} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {win && row && <EmailWindow key={`${win.bookingId}${win.kind}`} row={row} kind={win.kind} onClose={() => setWin(null)} />}
    </div>
  );
}

function Cells({ row, kind, onOpen }: { row: ConfirmationRow; kind: ClientEmailKind; onOpen: () => void }) {
  const s = row[kind];
  const settled = ["sent", "later", "skipped"].includes(s.stage);
  return (
    <>
      <td>
        <span className={`badge whitespace-nowrap ${STYLE[s.stage]}`}>{STAGE_LABEL[s.stage]}</span>
        {!settled && s.missing.length > 0 && <p className="mt-1 text-xs text-muted">Needs {s.missing.join(", ")}</p>}
        {s.stage === "waiting" && s.missing.length === 0 && <p className="mt-1 text-xs text-muted">You can confirm it anyway</p>}
        {s.stage === "scheduled" && <p className="mt-1 text-xs text-muted">{s.sendOn ? `Goes out ${short(s.sendOn)}, about 9 AM` : ""}</p>}
        {s.stage === "sent" && !s.byHand && s.sentAt && (
          <p className="mt-1 text-xs whitespace-nowrap text-muted" title={s.sentTo ?? undefined}>
            {fmtDateTime(s.sentAt)}
          </p>
        )}
        {s.stage !== "skipped" && (
          <button type="button" onClick={onOpen} className="mt-1 block text-xs font-semibold whitespace-nowrap text-royal hover:underline">
            {settled ? "View" : "Review & send"}
          </button>
        )}
      </td>
      <td>
        <Tick row={row} kind={kind} side={s} />
      </td>
    </>
  );
}

function Tick({ row, kind, side }: { row: ConfirmationRow; kind: ClientEmailKind; side: Side }) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const on = side.stage === "sent";
  return (
    <label className="flex flex-col items-center gap-0.5 whitespace-nowrap" title={on && !side.byHand ? "Sent by the system" : "Tick it if you told the client yourself"}>
      <input
        type="checkbox"
        className="h-4 w-4 cursor-pointer accent-royal disabled:opacity-50"
        checked={on}
        disabled={pending || (on && !side.byHand) || side.stage === "skipped"}
        aria-label={`${row.client}: ${KIND_LABEL[kind]} sent`}
        onChange={(e) => {
          const next = e.target.checked;
          start(async () => {
            const r = await tickClientEmail(row.bookingId, kind, next).catch(() => ({ error: "Not saved" }));
            setError("error" in r && r.error ? r.error : "");
          });
        }}
      />
      {on && side.byHand && <span className="text-[11px] text-muted">by hand</span>}
      {error && <span className="max-w-32 whitespace-normal text-center text-[11px] text-bad">{error}</span>}
    </label>
  );
}

// The email to read and edit, with a live preview of what the client gets, then Confirm or Send now.
function EmailWindow({ row, kind, onClose }: { row: ConfirmationRow; kind: ClientEmailKind; onClose: () => void }) {
  const s = row[kind];
  // what was on screen when it opened: the server refuses to send it if the dates changed since
  const [signature] = useState(row.signature);
  const [name, setName] = useState(row.contactName);
  const [subject, setSubject] = useState(s.mail.subject);
  const [body, setBody] = useState(s.mail.body);
  const [done, setDone] = useState("");
  const [busy, start] = useTransition();
  const readOnly = ["sent", "later", "skipped"].includes(s.stage);
  // only the contact can be added here; a missing trainer or place is fixed on the training itself
  const blocked = s.missing.filter((m) => !m.includes("contact email"));

  // the greeting follows the name; the rest of the text stays as edited
  const rename = (v: string) => {
    setName(v);
    setBody((b) => b.replace(/^Dear [^\n]*,/, `Dear ${firstName(v)},`));
  };
  const rewrite = () =>
    start(async () => {
      const d = await draftClientEmail(row.bookingId, kind, name);
      if ("subject" in d) {
        setSubject(d.subject);
        setBody(d.body);
      }
    });
  const preview = clientEmailHtml(body, s.mail.heading).replace("cid:meska-logo", "/brand/logo-horizontal-white-text.png");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white text-left shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${KIND_LABEL[kind]} for ${row.client}`}>
        <div className="flex items-start justify-between gap-3 border-b border-ice2 px-5 py-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {KIND_LABEL[kind]} · {row.client}
            </h3>
            <p className="text-xs text-muted">{row.program}</p>
          </div>
          <button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Close">
            ✕
          </button>
        </div>
        {done ? (
          <div className="space-y-4 p-8 text-center">
            <p className="rounded-xl bg-good-bg px-3 py-3 text-sm text-good">{done}</p>
            <button type="button" className="btn" onClick={onClose}>Close</button>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 gap-0 overflow-auto lg:grid-cols-2">
            <Form
              action={async (fd) => {
                const r = await submitClientEmail(fd);
                if ("ok" in r && r.ok) setDone(r.ok);
                return r;
              }}
              className="space-y-3 p-5"
            >
              <input type="hidden" name="booking_id" value={row.bookingId} />
              <input type="hidden" name="kind" value={kind} />
              <input type="hidden" name="signature" value={signature} />
              {blocked.length > 0 && s.stage !== "sent" && (
                <p className="rounded-xl bg-warn-bg px-3 py-2 text-xs text-warn">
                  Still missing: {blocked.join(", ")}.{" "}
                  <Link href={`/dashboard/${row.bookingId}`} className="font-semibold underline">Open the training</Link>
                </p>
              )}
              {row.unanswered > 0 && !readOnly && (
                <p className="rounded-xl bg-warn-bg px-3 py-2 text-xs text-warn">
                  The trainer hasn&apos;t confirmed {row.unanswered === 1 ? "1 day" : `${row.unanswered} days`} yet. You can still confirm this for the client; the trainer will still be asked to confirm.
                </p>
              )}
              {s.stage === "later" && <p className="rounded-xl bg-surface2 px-3 py-2 text-xs text-muted">You can confirm this 2 days before Day 1, once the dates confirmation is out. This is how it reads now.</p>}
              {/* Enter in a field must not confirm the email */}
              <fieldset disabled={readOnly} className="space-y-3" onKeyDown={(e) => e.key === "Enter" && e.target instanceof HTMLInputElement && e.preventDefault()}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold">
                    Point of contact
                    <input name="contact_name" className="input mt-1 w-full" value={name} onChange={(e) => rename(e.target.value)} placeholder="Full name" required />
                  </label>
                  <label className="block text-xs font-semibold">
                    Email
                    <input name="contact_email" type="email" className="input mt-1 w-full" defaultValue={row.contactEmail} placeholder="name@company.com" required />
                  </label>
                </div>
                <label className="block text-xs font-semibold">
                  Subject
                  <input name="subject" className="input mt-1 w-full" maxLength={MAX_SUBJECT} value={subject} onChange={(e) => setSubject(e.target.value)} required />
                </label>
                <label className="block text-xs font-semibold">
                  Email
                  <textarea name="body" className="input mt-1 h-80 w-full font-normal leading-relaxed" maxLength={MAX_BODY} value={body} onChange={(e) => setBody(e.target.value)} required />
                </label>
              </fieldset>
              {!readOnly && (
                <>
                  <p className="text-xs text-muted">
                    **bold**, &quot;- &quot; for a list, and an empty line between paragraphs.{" "}
                    <button type="button" className="font-semibold text-royal hover:underline" onClick={rewrite} disabled={busy}>
                      Back to the original text
                    </button>
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Send mode="confirm" className="btn" label={s.stage === "scheduled" ? "Save and keep scheduled" : "Confirm"} disabled={blocked.length > 0} />
                    <Send mode="now" className="btn-quiet" label="Send now" disabled={blocked.length > 0} />
                    {s.stage === "scheduled" && (
                      <button
                        type="button"
                        className="text-xs font-semibold text-bad hover:underline"
                        disabled={busy}
                        onClick={() =>
                          start(async () => {
                            const r = await cancelClientEmail(row.bookingId, kind);
                            setDone(r.ok ?? r.error ?? "");
                          })
                        }
                      >
                        Don&apos;t send it
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-muted">
                    <b>Confirm</b>: the system sends it {s.autoOn ? `on ${short(s.autoOn)} at about 9 AM` : "right away, since its time has come"}. <b>Send now</b>: it goes out at once. {row.growthName ? `You and ${row.growthName} (who created the training) are` : "You're"} in CC, and replies come to you.
                  </p>
                </>
              )}
            </Form>
            <div className="border-t border-ice2 bg-[#F5F7FC] lg:border-t-0 lg:border-l">
              <p className="px-5 pt-4 text-xs text-muted">
                Preview · <b className="text-ink">{subject || "…"}</b>
              </p>
              <iframe title="Email preview" srcDoc={preview} className="h-[70vh] w-full border-0" sandbox="allow-same-origin" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Send({ mode, label, className, disabled }: { mode: "confirm" | "now"; label: string; className: string; disabled: boolean }) {
  if (disabled)
    return (
      <button type="button" className={className} disabled>
        {label}
      </button>
    );
  return (
    <Submit className={className} pending="Working…" name="mode" value={mode}>
      {label}
    </Submit>
  );
}
