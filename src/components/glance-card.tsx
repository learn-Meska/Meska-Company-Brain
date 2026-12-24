"use client";

import { useRef, useState, useTransition } from "react";
import { sayAvailable } from "@/app/(app)/me/actions";
import type { GlanceCard } from "@/lib/all-trainings";
import { fmtDate, fmtTime } from "@/lib/format";

// A card of the All trainings calendar. One still to come opens a small window where the trainer says they're
// available for it, or takes that back. It never says more than the card itself (no client name).
export function GlanceCardView({ c, className }: { c: GlanceCard; className: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const look = `block w-full rounded-sm border px-1.5 py-1 text-center text-[10.5px] leading-tight shadow-[1px_2px_3px_rgba(0,0,0,.12)] ${className}`;
  const badge = (text: string, color: string) => <span className={`rounded-full px-1.5 py-px text-[9px] font-bold tracking-wide text-white ${color}`}>{text}</span>;
  const body = (
    <>
      <span className="mb-0.5 flex flex-wrap justify-center gap-1">
        {badge(c.kind, c.kind === "B2C" ? "bg-[#7C3AED]" : "bg-navy")}
        {c.mine && badge("Yours", "bg-blue")}
        {c.backup && badge("Backup", "bg-[#0E7490]")}
        {c.said && badge("✓ Available", "bg-[#15803D]")}
      </span>
      <span className="block break-words font-semibold">{c.title}</span>
      <span className="block"><b>Trainer:</b> {c.trainer}</span>
      <span className="block"><b>Time:</b> {fmtTime(c.start_time)} - {fmtTime(c.end_time)}</span>
      <span className="block break-words"><b>Location:</b> {c.where}</span>
    </>
  );
  if (!c.canSay) return <div className={look}>{body}</div>;

  function save() {
    setErr("");
    start(async () => {
      const r = await sayAvailable(c.kind.toLowerCase(), c.id, !c.said).catch(() => ({ error: "Couldn't save. Check your connection and try again." }));
      if ("error" in r) setErr(r.error);
      else dialog.current?.close();
    });
  }
  return (
    <>
      <button type="button" className={`${look} cursor-pointer transition hover:-translate-y-0.5 hover:border-blue`} onClick={() => { setErr(""); dialog.current?.showModal(); }}>{body}</button>
      <dialog ref={dialog} aria-label={c.title} onClick={(e) => e.target === dialog.current && dialog.current?.close()} className="m-auto w-[min(420px,calc(100vw-24px))] rounded-2xl border border-ds-border bg-ds-surface p-0 text-left shadow-2xl backdrop:bg-[#0B1E3A]/50">
        <div className="space-y-4 p-5">
          <div>
            <h2 className="text-lg font-semibold text-ds-heading">{c.title}</h2>
            <p className="text-sm text-ds-text">{fmtDate(c.date)} · {fmtTime(c.start_time)} – {fmtTime(c.end_time)}</p>
            <p className="text-sm text-ds-text">Trainer: {c.trainer} · {c.where}</p>
          </div>
          <p className="rounded-xl bg-ds-primary-soft px-3 py-2 text-sm text-ds-heading">
            {c.said ? "You told Training Excellence you're available for this training." : "This tells Training Excellence you're available for this training. It doesn't assign you: they email you if you're chosen."}
          </p>
          {err && <p className="rounded-xl bg-bad-bg px-3 py-2 text-sm text-bad">{err}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={save} className={`ds-btn ${c.said ? "ds-btn-outline" : "ds-btn-primary"}`}>{pending ? "Saving…" : c.said ? "I'm no longer available" : "I am available for this"}</button>
            <button type="button" onClick={() => dialog.current?.close()} className="ds-btn border border-ds-border bg-ds-surface text-ds-heading">Close</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
