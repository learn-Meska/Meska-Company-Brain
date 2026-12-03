"use client";

import { useEffect, useState } from "react";
import { Form, Submit } from "@/components/form";
import { askClientForCertificates, draftClientRequest } from "@/app/(app)/admin/certificates/actions";
import { MAX_BODY, MAX_SUBJECT, clientEmailHtml } from "@/lib/certificate";

type Props = {
  bookingId: string;
  client: string;
  program: string;
  contactName: string;
  contactEmail: string;
  needNames: boolean;
  needLogo: boolean;
  requested: string | null;
};

// The "Ask client" window on the certificates dashboard: who to email and what to ask for, then the email
// itself, written for this client, to edit, with a live preview of exactly what they'll get.
export function AskClient(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold whitespace-nowrap text-royal hover:underline">
        {props.requested ? "Ask again" : "Ask client"}
      </button>
      {open && <AskClientWindow {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function AskClientWindow(props: Props & { onClose: () => void }) {
  const [name, setName] = useState(props.contactName);
  const [names, setNames] = useState(props.needNames);
  const [logo, setLogo] = useState(props.needLogo);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [edited, setEdited] = useState(false);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);

  // the template follows the name and what's asked for, until the text is edited by hand
  useEffect(() => {
    if (edited) return;
    let gone = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      const d = await draftClientRequest(props.bookingId, name, { names, logo });
      if (gone) return;
      if ("subject" in d) {
        setSubject(d.subject);
        setBody(d.body);
      }
      setLoading(false);
    }, 300);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [props.bookingId, name, names, logo, edited, version]);

  // the real email carries the Meska logo as an attachment; the preview loads it from the site
  const preview = clientEmailHtml(body).replace("cid:meska-logo", `${window.location.origin}/brand/logo-horizontal-white-text.png`);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={props.onClose}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white text-left shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-ice2 px-5 py-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Ask {props.client} for what&apos;s missing</h3>
            <p className="text-xs text-muted">{props.program}</p>
          </div>
          <button type="button" onClick={props.onClose} className="text-muted hover:text-ink" aria-label="Close">
            ✕
          </button>
        </div>
        <div className="grid min-h-0 flex-1 gap-0 overflow-auto lg:grid-cols-2">
          <Form action={askClientForCertificates} className="space-y-3 p-5">
            <input type="hidden" name="booking_id" value={props.bookingId} />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold">
                Point of contact
                <input name="contact_name" className="input mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" required />
              </label>
              <label className="block text-xs font-semibold">
                Email
                <input name="contact_email" type="email" className="input mt-1 w-full" defaultValue={props.contactEmail} placeholder="name@company.com" required />
              </label>
            </div>
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <legend className="mb-1 text-xs font-semibold">Ask for</legend>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="ask_names" value="1" checked={names} onChange={(e) => setNames(e.target.checked)} />
                The final list of attendees
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="ask_logo" value="1" checked={logo} onChange={(e) => setLogo(e.target.checked)} />
                The logo (white and regular)
              </label>
            </fieldset>
            <label className="block text-xs font-semibold">
              Subject
              <input
                name="subject"
                className="input mt-1 w-full"
                maxLength={MAX_SUBJECT}
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setEdited(true);
                }}
                required
              />
            </label>
            <label className="block text-xs font-semibold">
              Email
              <textarea
                name="body"
                className="input mt-1 h-72 w-full font-normal leading-relaxed"
                maxLength={MAX_BODY}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  setEdited(true);
                }}
                required
              />
            </label>
            <p className="text-xs text-muted">
              Write **bold** for bold, start lines with &quot;1.&quot; or &quot;-&quot; for a list, and leave an empty line between paragraphs.
              {edited && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="font-semibold text-royal hover:underline"
                    onClick={() => {
                      setEdited(false);
                      setVersion((v) => v + 1);
                    }}
                  >
                    Back to the template
                  </button>
                </>
              )}
            </p>
            <p className="text-xs text-muted">Sent from the system, with you in CC. A name or email typed here is saved on the training.</p>
            <Submit pending="Sending…">Send email</Submit>
          </Form>
          <div className="border-t border-ice2 bg-[#F5F7FC] lg:border-t-0 lg:border-l">
            <p className="px-5 pt-4 text-xs text-muted">
              Preview · <b className="text-ink">{subject || "…"}</b>
            </p>
            {loading && !body ? (
              <p className="p-5 text-sm text-muted">Writing the email…</p>
            ) : (
              <iframe title="Email preview" srcDoc={preview} className="h-[60vh] w-full border-0" sandbox="allow-same-origin" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
