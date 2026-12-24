import Link from "next/link";
import type { ReactNode } from "react";
import { B2CRespond } from "@/components/b2c-respond";
import { B2CFileDownload, B2CFileRemove, B2CFileUploader } from "@/components/b2c-files";
import { FeedbackDialog } from "@/components/feedback-dialog";
import { FeedbackResults } from "@/components/feedback-results";
import { FeedbackShare } from "@/components/feedback-share";
import { CalendarIcon, LayersIcon, PenIcon, UsersIcon } from "@/components/icons";
import { StatusBadge } from "@/components/status";
import { siteUrl } from "@/lib/email";
import { b2cFeedback } from "@/lib/feedback";
import { feedbackAlwaysOpen, takesFeedback } from "@/lib/feedback-mode";
import { feedbackWindow, fmtDate, fmtDateTime, fmtTime, isPast, todayISO } from "@/lib/format";
import { db } from "@/lib/supabase";
import { supportLines, supportNames } from "@/lib/support";

export type B2CTicketRow = {
  id: string;
  program: string;
  cohort: string;
  format: string;
  day_number: number;
  session: string;
  date: string;
  start_time: string;
  end_time: string;
  location: string | null;
  trainer_name: string | null;
  trainer_id: string | null;
  status: string;
  delivered: boolean;
  feedback_token: string;
  trainer_comment: string | null;
  cofacilitator_id: string | null;
  shadower_ids: string[] | null;
  backup_ids: string[] | null;
  meeting_link: string | null;
};
export const B2C_TICKET_SELECT = "id, program, cohort, format, day_number, session, date, start_time, end_time, location, trainer_name, trainer_id, status, delivered, feedback_token, trainer_comment, cofacilitator_id, shadower_ids, backup_ids, meeting_link";

type FileRow = { id: string; kind: "content" | "audio" | "transcript"; file_name: string; size_bytes: number | null; created_at: string };
const mb = (n: number | null) => (n ? `${Math.max(0.1, n / 1048576).toFixed(1)} MB` : "");
// What this viewer may do with the session's files (decided by the page, rules in src/lib/b2c-files.ts).
export type B2CFileRights = { content: boolean; audio: boolean; remove: boolean };

function Panel({ icon, title, meta, action, children }: { icon: ReactNode; title: string; meta?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="ds-card overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-ds-border px-5 py-3.5">
        <h2 className="flex items-center gap-2.5 text-sm font-semibold text-ds-heading">
          <span className="ds-icon-soft h-8 w-8">{icon}</span>
          {title}
          {meta && <span className="text-xs font-normal text-ds-text">{meta}</span>}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}

// One B2C session, laid out like a B2B training day's ticket: for its trainer (trainerView) or the booking team.
export async function B2CTicket({ s, trainerView = false, rights = { content: false, audio: false, remove: false } }: { s: B2CTicketRow; trainerView?: boolean; rights?: B2CFileRights }) {
  const { data: fileRows } = await db().from("b2c_materials").select("id, kind, file_name, size_bytes, created_at").eq("b2c_session_id", s.id).order("created_at");
  const files = (fileRows ?? []) as FileRow[];
  const transcribed = files.some((f) => f.kind === "transcript");
  const fileList = (kind: "content" | "audio" | "transcript", empty: string) => {
    const list = files.filter((f) => f.kind === kind);
    return list.length === 0 ? (
      <p className="rounded-xl bg-ds-subtle/50 px-4 py-6 text-center text-sm text-ds-text">{empty}</p>
    ) : (
      <ul className="divide-y divide-ds-border rounded-xl border border-ds-border">
        {list.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <B2CFileDownload id={f.id} name={f.file_name} />
            <span className="flex items-center gap-3 text-xs text-ds-text">
              {[mb(f.size_bytes), fmtDateTime(f.created_at)].filter(Boolean).join(" · ")}
              {rights.remove && <B2CFileRemove id={f.id} name={f.file_name} />}
            </span>
          </li>
        ))}
      </ul>
    );
  };
  // the other sessions of the same cohort (the trainer sees only their own as links)
  const { data: cohortRows } = await db()
    .from("b2c_sessions")
    .select("id, day_number, session, date, start_time, end_time, trainer_id, status")
    .eq("program", s.program)
    .eq("cohort", s.cohort)
    .neq("status", "cancelled")
    .order("date")
    .order("start_time");
  const sessions = (cohortRows ?? []) as { id: string; day_number: number; session: string; date: string; start_time: string; end_time: string; trainer_id: string | null; status: string }[];
  const today = todayISO();
  const online = s.format === "online";
  const isLink = !!s.location && /^https?:\/\//.test(s.location);
  const qr = takesFeedback(s.status);
  const fb = qr ? await b2cFeedback(s.id) : null;
  const win = feedbackWindow(s);
  const alwaysOpen = await feedbackAlwaysOpen();
  const feedbackClosed = !alwaysOpen && isPast(win.closes);
  const feedbackUrl = `${siteUrl()}/f/${s.feedback_token}`;
  const closeLabel = win.closes.toLocaleString("en-GB", { timeZone: "Africa/Cairo", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  const facts: [string, ReactNode][] = [
    ["Date", fmtDate(s.date, { weekday: "short", day: "numeric", month: "short", year: "numeric" })],
    ["Time", `${fmtTime(s.start_time)} – ${fmtTime(s.end_time)}`],
    [
      "Location",
      isLink ? (
        <a href={s.location!} target="_blank" rel="noopener" className="text-ds-primary hover:underline">Join online ↗</a>
      ) : (
        s.location || (online ? "Online" : <span className="text-ds-text">To be confirmed</span>)
      ),
    ],
    s.meeting_link
      ? ["Zoom link", <a key="z" href={s.meeting_link} target="_blank" rel="noopener" className="text-ds-primary hover:underline">Join Zoom ↗</a>]
      : ["Format", online ? "Online" : "Offline"],
  ];
  const details: [string, ReactNode][] = [
    ["Trainer", s.trainer_name ?? "Needs a trainer"],
    ...supportLines(s, await supportNames([s])),
    ["Program", s.program],
    ["Cohort", s.cohort],
    ["Session", s.session],
    ["Type", "B2C course"],
    ...(s.trainer_comment && !trainerView ? [["Trainer comment", s.trainer_comment] as [string, ReactNode]] : []),
  ];

  return (
    <div className="space-y-5">
      <header className="ds-card relative overflow-hidden p-5 sm:p-6">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-[#7C3AED]" />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#7C3AED]/[0.08] px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#7C3AED]">
              <CalendarIcon size={13} /> B2C · Day {s.day_number}
              {sessions.length > 1 ? ` of ${sessions.length}` : ""}
            </span>
            <h1 className="mt-3 text-2xl font-semibold tracking-tight text-ds-heading">{s.program} {s.cohort}</h1>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-ds-text">
              <UsersIcon size={15} /> {s.session}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.delivered && <span className="badge bg-good-bg text-good">Delivered</span>}
            <StatusBadge status={s.status} />
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {facts.map(([k, v]) => (
            <div key={k} className="min-w-0 rounded-xl bg-ds-subtle/70 px-4 py-3">
              <dt className="text-xs font-medium uppercase tracking-wider text-ds-text">{k}</dt>
              <dd className="mt-0.5 break-words font-semibold text-ds-heading">{v}</dd>
            </div>
          ))}
        </dl>

        {(qr || s.status === "awaiting_trainer") && (
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-ds-border pt-5">
            {trainerView && s.status === "awaiting_trainer" && s.date >= today && <B2CRespond ids={[s.id]} />}
            {fb && (
              <FeedbackDialog count={fb.count} subtitle={`${s.session} · ${fmtDate(s.date)} · ${feedbackClosed ? "Closed" : alwaysOpen ? "Open any time" : `Open until ${closeLabel}`}`}>
                <div className="space-y-4">
                  {!feedbackClosed && (
                    <p className="break-all rounded-xl border border-ds-border bg-ds-surface px-4 py-3 text-xs text-ds-text">
                      Form link: <a href={feedbackUrl} target="_blank" className="text-ds-primary hover:underline">{feedbackUrl}</a>
                    </p>
                  )}
                  {fb.count === 0 ? (
                    <div className="rounded-xl border border-ds-border bg-ds-surface px-6 py-10 text-center">
                      <p className="font-semibold text-ds-heading">No feedback yet</p>
                      <p className="mt-1 text-sm text-ds-text">Show the QR code to participants at the end of the session.</p>
                    </div>
                  ) : (
                    <FeedbackResults fb={fb} />
                  )}
                </div>
              </FeedbackDialog>
            )}
            {qr && <FeedbackShare url={feedbackUrl} qrHref={`/b2c/${s.id}/qr`} />}
            {!qr && s.status === "awaiting_trainer" && (
              <span className="text-xs text-ds-text">{trainerView ? "The feedback QR code appears once you confirm this session." : "The feedback QR code appears once the trainer confirms."}</span>
            )}
          </div>
        )}
      </header>

      <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
        <Panel icon={<PenIcon size={16} />} title={trainerView ? "Content for your session" : "Content"} meta={`(${files.filter((f) => f.kind === "content").length})`} action={rights.content ? <B2CFileUploader sessionId={s.id} kind="content" /> : undefined}>
          <div className="p-5">{fileList("content", trainerView ? "No content shared yet." : "No content shared yet. Upload the slides, guide or files the trainer needs; they're emailed when you do.")}</div>
        </Panel>
        <Panel icon={<LayersIcon size={16} />} title="Session audio" meta={`(${files.filter((f) => f.kind === "audio").length})`} action={rights.audio ? <B2CFileUploader sessionId={s.id} kind="audio" /> : undefined}>
          <div className="p-5">{fileList("audio", s.date > todayISO() ? "The audio can be added once the session day has come." : "No audio yet. Upload the session recording (MP3, M4A or WAV).")}
            {transcribed && (
              <div className="mt-4">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ds-text">Transcript</h3>
                {fileList("transcript", "")}
              </div>
            )}
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <Panel icon={<CalendarIcon size={16} />} title="Cohort sessions" meta={`(${sessions.length})`}>
          <ol className="divide-y divide-ds-border">
            {sessions.map((d) => {
              const current = d.id === s.id;
              const opens = !trainerView || d.trainer_id === s.trainer_id;
              const past = d.date < today;
              const body = (
                <div className={`flex items-center gap-3 px-5 py-3 transition ${current ? "bg-ds-primary-soft" : opens ? "hover:bg-ds-subtle/60" : ""}`}>
                  <div className={`grid w-12 flex-none place-items-center rounded-xl py-1.5 text-center ${current ? "bg-ds-primary text-white" : past ? "bg-ds-subtle text-ds-text" : "border border-ds-border bg-ds-surface text-ds-heading"}`}>
                    <span className="text-[10px] font-semibold uppercase tracking-wider opacity-80">{fmtDate(d.date, { month: "short" })}</span>
                    <span className="text-lg font-bold leading-tight tabular-nums">{fmtDate(d.date, { day: "numeric" })}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-semibold ${past && !current ? "text-ds-text" : "text-ds-heading"}`}>Day {d.day_number}</span>
                      <span className="truncate text-xs text-ds-text">{d.session}</span>
                      {current && <span className="rounded-full bg-ds-primary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">Viewing</span>}
                    </div>
                    <div className="truncate text-xs text-ds-text">
                      {fmtDate(d.date, { weekday: "short" })} · {fmtTime(d.start_time)} – {fmtTime(d.end_time)}
                    </div>
                    {!opens && <div className="text-xs text-ds-text">{d.trainer_id ? "Another trainer" : "Trainer not assigned yet"}</div>}
                  </div>
                </div>
              );
              return <li key={d.id}>{current || !opens ? body : <Link href={`/b2c/${d.id}`}>{body}</Link>}</li>;
            })}
          </ol>
        </Panel>

        <section className="ds-card p-5 lg:sticky lg:top-20">
          <dl className="space-y-3">
            {details.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 text-sm">
                <dt className="flex-none text-ds-text">{k}</dt>
                <dd className="min-w-0 text-right font-medium text-ds-heading">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}
