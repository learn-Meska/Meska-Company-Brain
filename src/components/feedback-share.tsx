"use client";

import { useState } from "react";
import { DownloadIcon } from "@/components/icons";

// The participant feedback form of one session: copy its link to share it directly, open it, or download the QR code.
// size "sm" fits a table row or a calendar card.
export function FeedbackShare({ url, qrHref, size = "md" }: { url: string; qrHref: string; size?: "md" | "sm" }) {
  const [state, setState] = useState<"" | "copied" | "manual">("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
      setTimeout(() => setState(""), 2000);
    } catch {
      // no clipboard access (old browser, or not allowed): show the link to copy by hand
      setState("manual");
    }
  }
  if (size === "sm")
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={copy} className="rounded-full bg-navy px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-blue" title={url}>
          {state === "copied" ? "Link copied ✓" : "Copy link"}
        </button>
        <a href={qrHref} className="rounded-full bg-navy px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-blue" title="Download the feedback QR code">
          QR code
        </a>
        {state === "manual" && <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="w-full rounded border border-line px-1 text-[10px]" aria-label="Feedback link" />}
      </span>
    );
  return (
    <div className="w-full space-y-2 rounded-xl border border-ds-border bg-ds-subtle/50 p-3">
      <div className="text-xs font-medium uppercase tracking-wider text-ds-text">Participant feedback form</div>
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="input min-w-0 flex-1 py-1.5 text-xs" aria-label="Feedback link" />
        <button type="button" onClick={copy} className="ds-btn ds-btn-primary">{state === "copied" ? "Copied ✓" : "Copy link"}</button>
        <a href={qrHref} className="ds-btn border border-ds-border bg-ds-surface text-ds-heading hover:border-ds-primary/50">
          <DownloadIcon size={16} /> QR code
        </a>
      </div>
      {state === "manual" && <p className="text-xs text-ds-text">Copying isn&apos;t allowed in this browser. Select the link above and copy it.</p>}
    </div>
  );
}
