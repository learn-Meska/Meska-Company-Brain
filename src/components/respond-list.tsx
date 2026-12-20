"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { respondBookings } from "@/app/(app)/bookings/actions";
import { respondB2C } from "@/app/(app)/me/b2c/actions";

const OFFLINE = { error: "That didn't go through. Check your connection and try again." };
const GHOST = "ds-btn border border-ds-border bg-ds-surface text-ds-heading hover:border-ds-primary/50";

export type RespondItem = { id: string; title: string; when: string; detail: string; href?: string; past?: boolean };

// The trainer's unanswered assignments: tick one, some or all of them, then confirm or decline them together.
export function RespondList({ kind, items }: { kind: "b2b" | "b2c"; items: RespondItem[] }) {
  const router = useRouter();
  const [ticked, setTicked] = useState<string[]>(items.length === 1 ? [items[0].id] : []);
  const [declining, setDeclining] = useState(false);
  const [comment, setComment] = useState("");
  const [m, setM] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, start] = useTransition();
  // only what is still on the page: an answered or cancelled day can't stay ticked
  const ids = items.filter((i) => ticked.includes(i.id)).map((i) => i.id);
  const n = ids.length;
  const all = n > 0 && n === items.length;
  const toggle = (id: string) => setTicked(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const go = (accept: boolean) =>
    start(async () => {
      const r = await (kind === "b2b" ? respondBookings : respondB2C)(ids, accept, accept ? "" : comment).catch(() => OFFLINE);
      setM(r);
      if ("error" in r && r.error) return;
      setTicked([]);
      setDeclining(false);
      setComment("");
      router.refresh();
    });
  // stays mounted once everything is answered, so the trainer still sees the result
  const message = m && (
    <p role="status" className={`rounded-xl px-4 py-3 text-sm ${m.error ? "bg-bad-bg text-bad" : "bg-good-bg text-good"}`}>
      {m.error ?? m.ok}
    </p>
  );
  if (!items.length) return message;
  return (
    <section className="space-y-3">
      <div className="ds-card overflow-hidden border-ds-primary/40">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ds-border bg-ds-primary-soft/60 px-4 py-3">
          <label className="flex cursor-pointer items-center gap-3 text-sm font-semibold text-ds-heading">
            <input
              type="checkbox"
              className="h-5 w-5 accent-blue"
              checked={all}
              ref={(el) => {
                if (el) el.indeterminate = n > 0 && !all;
              }}
              disabled={pending}
              onChange={() => setTicked(all ? [] : items.map((i) => i.id))}
            />
            {n ? `${n} of ${items.length} selected` : `Select all ${items.length} to confirm or decline`}
          </label>
          {!declining && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="ds-btn ds-btn-primary" disabled={pending || !n} onClick={() => go(true)}>
                ✓ Confirm{n > 1 ? ` ${n}` : ""}
              </button>
              <button type="button" className={GHOST} disabled={pending || !n} onClick={() => setDeclining(true)}>
                Decline{n > 1 ? ` ${n}` : ""}
              </button>
            </div>
          )}
        </div>
        {declining && (
          <div className="space-y-3 border-b border-ds-border px-4 py-3">
            <textarea
              autoFocus
              aria-label="Why can't you take it?"
              className="w-full rounded-xl border border-ds-border bg-ds-surface px-4 py-3 text-sm outline-none focus:border-ds-primary focus:ring-2 focus:ring-ds-primary/20"
              rows={2}
              maxLength={2000}
              placeholder={n > 1 ? `Why can't you take these ${n}? The reason goes with all of them.` : "Why can't you take it?"}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="ds-btn bg-bad text-white hover:brightness-110" disabled={pending || !n || !comment.trim()} onClick={() => go(false)}>
                Send decline{n > 1 ? ` for ${n}` : ""}
              </button>
              <button type="button" className={GHOST} disabled={pending} onClick={() => setDeclining(false)}>
                Back
              </button>
            </div>
          </div>
        )}
        <ul className="divide-y divide-ds-border">
          {items.map((i) => (
            <li key={i.id} className={`flex items-center gap-3 px-4 ${ids.includes(i.id) ? "bg-ds-primary-soft/40" : ""}`}>
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3">
                <input type="checkbox" className="h-5 w-5 flex-none accent-blue" checked={ids.includes(i.id)} disabled={pending} onChange={() => toggle(i.id)} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ds-heading">{i.title}</span>
                  <span className="block text-sm text-ds-text">{i.when}</span>
                  <span className="block break-words text-xs text-ds-text">{i.detail}</span>
                  {i.past && <span className="badge mt-1 bg-warn-bg text-warn">Date passed</span>}
                </span>
              </label>
              {i.href && (
                <Link href={i.href} className="flex-none text-sm font-medium text-blue hover:underline" aria-label={`Details of ${i.title}`}>
                  Details
                </Link>
              )}
            </li>
          ))}
        </ul>
      </div>
      {message}
    </section>
  );
}
