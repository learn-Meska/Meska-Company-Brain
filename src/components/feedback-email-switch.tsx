"use client";

import { useState, useTransition } from "react";
import { setFeedbackEmails } from "@/app/(app)/feedback/actions";

// The signed-in admin's own copy of every session's feedback.
export function FeedbackEmailSwitch({ initial, email }: { initial: boolean; email: string }) {
  const [on, setOn] = useState(initial);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const flip = () =>
    start(async () => {
      const r = await setFeedbackEmails(!on).catch(() => ({ error: "That didn't go through. Check your connection and try again." }));
      setError("error" in r && r.error ? r.error : "");
      if (!("error" in r && r.error)) setOn(!on);
    });
  return (
    <section className="ds-card flex flex-wrap items-center gap-4 p-5">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold text-ds-heading">Email me every session&apos;s feedback</h2>
        <p className="text-sm text-ds-text">
          {on ? <>B2B and B2C feedback goes to <b>{email}</b> with an Excel file, 30 minutes after each session ends. Answers that come later are sent in an updated copy. Training Excellence gets the same email.</> : "Off. Turn it on to get each session's B2B and B2C feedback by email, with an Excel file. Training Excellence gets them either way."}
        </p>
        {error && <p className="mt-2 rounded-xl bg-bad-bg px-4 py-2.5 text-sm text-bad">{error}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Email me every session's feedback"
        disabled={pending}
        onClick={flip}
        className={`relative h-7 w-12 flex-none rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ds-primary/30 disabled:opacity-60 ${on ? "bg-ds-primary" : "bg-[#D5DAE3]"}`}
      >
        <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow-sm transition ${on ? "translate-x-5" : ""}`} />
      </button>
    </section>
  );
}
