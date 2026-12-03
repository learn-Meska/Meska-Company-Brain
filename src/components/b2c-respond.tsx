"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { respondB2C } from "@/app/(app)/me/b2c/actions";

const OFFLINE = { error: "That didn't go through. Check your connection and try again." };

// Confirm or decline one B2C session, or confirm all of them at once.
export function B2CRespond({ ids, all = false }: { ids: string[]; all?: boolean }) {
  const router = useRouter();
  const [declining, setDeclining] = useState(false);
  const [comment, setComment] = useState("");
  const [m, setM] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, start] = useTransition();
  const go = (accept: boolean) =>
    start(async () => {
      const r = await respondB2C(ids, accept, comment).catch(() => OFFLINE);
      setM(r);
      if (!r.error) router.refresh();
    });
  if (all)
    return (
      <div className="flex flex-col items-end gap-1">
        <button className="ds-btn ds-btn-primary" disabled={pending} onClick={() => go(true)}>
          ✓ Confirm all {ids.length}
        </button>
        {m?.error && <p className="text-xs text-bad">{m.error}</p>}
      </div>
    );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {!declining ? (
          <>
            <button className="ds-btn ds-btn-primary" disabled={pending} onClick={() => go(true)}>
              ✓ I confirm
            </button>
            <button className="ds-btn border border-ds-border bg-ds-surface text-ds-heading hover:border-ds-primary/50" disabled={pending} onClick={() => setDeclining(true)}>
              I can&apos;t take it
            </button>
          </>
        ) : (
          <>
            <button className="ds-btn bg-bad text-white hover:brightness-110" disabled={pending} onClick={() => go(false)}>
              Send decline
            </button>
            <button className="ds-btn border border-ds-border bg-ds-surface text-ds-heading" onClick={() => setDeclining(false)}>
              Back
            </button>
          </>
        )}
      </div>
      {declining && (
        <textarea
          className="w-full rounded-xl border border-ds-border bg-ds-surface px-4 py-3 text-sm outline-none focus:border-ds-primary focus:ring-2 focus:ring-ds-primary/20"
          rows={2}
          placeholder="Why can't you take it?"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      )}
      {m && <p className={`rounded-xl px-3 py-2 text-sm ${m.error ? "bg-bad-bg text-bad" : "bg-good-bg text-good"}`}>{m.error ?? m.ok}</p>}
    </div>
  );
}
