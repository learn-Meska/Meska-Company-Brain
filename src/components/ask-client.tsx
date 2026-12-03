"use client";

import { useState } from "react";
import { Form, Submit } from "@/components/form";
import { askClientForCertificates } from "@/app/(app)/admin/certificates/actions";

// The "Ask client" window on the certificates dashboard: who to email and what to ask for, with a preview.
export function AskClient(props: { bookingId: string; client: string; program: string; contactName: string; contactEmail: string; needNames: boolean; needLogo: boolean; requested: string | null }) {
  const [name, setName] = useState(props.contactName);
  const [names, setNames] = useState(props.needNames);
  const [logo, setLogo] = useState(props.needLogo);
  const preview = `/admin/certificates/client-email?booking=${props.bookingId}&names=${names ? 1 : 0}&logo=${logo ? 1 : 0}&name=${encodeURIComponent(name)}`;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold whitespace-nowrap text-royal hover:underline">
        {props.requested ? "Ask again" : "Ask client"}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-sm rounded-xl bg-white p-5 text-left shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-ink">Ask {props.client} for what&apos;s missing</h3>
                <p className="text-xs text-muted">{props.program}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="text-muted hover:text-ink" aria-label="Close">
                ✕
              </button>
            </div>
            <Form action={askClientForCertificates} className="space-y-3">
              <input type="hidden" name="booking_id" value={props.bookingId} />
              <label className="block text-xs font-semibold">
                Point of contact
                <input name="contact_name" className="input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" required />
              </label>
              <label className="block text-xs font-semibold">
                Email
                <input name="contact_email" type="email" className="input mt-1 w-full" defaultValue={props.contactEmail} placeholder="name@company.com" required />
              </label>
              <fieldset className="space-y-1 text-sm">
                <legend className="text-xs font-semibold">Ask for</legend>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="ask_names" value="1" checked={names} onChange={(e) => setNames(e.target.checked)} />
                  The final list of attendees
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="ask_logo" value="1" checked={logo} onChange={(e) => setLogo(e.target.checked)} />
                  The logo (white and regular versions)
                </label>
              </fieldset>
              <p className="text-xs text-muted">Sent from the system, signed by the Meska AI team, with you in CC. A name or email typed here is saved on the training.</p>
              <div className="flex items-center gap-3">
                <Submit pending="Sending…">Send email</Submit>
                <a href={preview} target="_blank" rel="noreferrer" className="text-xs font-semibold text-royal hover:underline">
                  Preview the email
                </a>
              </div>
            </Form>
          </div>
        </div>
      )}
    </>
  );
}
