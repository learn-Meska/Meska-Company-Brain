"use client";

import { useState, useTransition } from "react";
import { markCertificates } from "@/app/(app)/admin/certificates/actions";
import { fmtDate } from "@/lib/format";

// A box on the certificates dashboard, ticked by hand: printed, or handed to the trainer. Shows the day it was ticked.
export function CertificateCheck({ bookingId, field, at, label }: { bookingId: string; field: "printed" | "delivered"; at: string | null; label: string }) {
  const [when, setWhen] = useState(at);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const flip = (on: boolean) =>
    start(async () => {
      const r = await markCertificates(bookingId, field, on).catch(() => ({ error: "That didn't go through. Check your connection and try again." }));
      if ("error" in r && r.error) return setError(r.error);
      setError("");
      setWhen("at" in r ? (r.at ?? null) : null);
    });
  return (
    <label className="flex flex-col items-center gap-0.5 whitespace-nowrap" title={error || undefined}>
      <input type="checkbox" className="h-4 w-4 cursor-pointer accent-royal disabled:opacity-50" checked={!!when} disabled={pending} onChange={(e) => flip(e.target.checked)} aria-label={label} />
      {when && <span className="text-[11px] text-muted">{fmtDate(when.slice(0, 10), { day: "numeric", month: "short" })}</span>}
      {error && <span className="text-[11px] text-bad">Not saved</span>}
    </label>
  );
}
