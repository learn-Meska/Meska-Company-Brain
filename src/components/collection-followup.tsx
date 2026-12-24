"use client";

import { useEffect, useState } from "react";
import { previewFollowUp, sendFollowUp } from "@/app/(app)/collections/actions";
import { Form, Submit } from "@/components/form";

type Props = { id: string; status: string; training: string; month: string; last: string; lastText: string; max: number };
type Mail = Extract<Awaited<ReturnType<typeof previewFollowUp>>, { subject: string }>;

// "Follow up" next to a training on Collections: the email first, to check and edit; nothing is sent until Send.
export function CollectionFollowUp(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-ghost btn-sm whitespace-nowrap">{props.last ? "Follow up again" : "Follow up"}</button>
      {props.lastText && <div className="mt-1 text-xs text-muted">{props.lastText}</div>}
      {open && <Window {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function Window(props: Props & { onClose: () => void }) {
  const { id, status, onClose } = props;
  const [to, setTo] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [mail, setMail] = useState<Mail | null>(null);
  const [error, setError] = useState("");
  // what was sent when the window opened, so a second click on Send is refused
  const [last] = useState(props.last);

  useEffect(() => {
    let gone = false;
    const timer = setTimeout(async () => {
      try {
        const m = await previewFollowUp(id, status, to, message);
        if (gone) return;
        if ("error" in m) return setError(m.error ?? "");
        setError("");
        setMail(m);
      } catch {
        if (!gone) setError("The email couldn't load. Check the connection and try again.");
      }
    }, message == null ? 0 : 400);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, status, to, message]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white text-left shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Follow up on ${props.training}`}>
        <div className="flex items-start justify-between gap-3 border-b border-ice2 px-5 py-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Follow up on {props.training}</h3>
            <p className="text-xs text-muted">{props.month}{props.lastText && ` · ${props.lastText}`}</p>
          </div>
          <button type="button" onClick={onClose} className="text-muted hover:text-ink" aria-label="Close">✕</button>
        </div>
        {error && <p className="bg-bad-bg px-5 py-3 text-sm text-bad" role="alert">{error}</p>}
        {!mail ? (
          !error && <p className="p-5 text-sm text-muted">Writing the email…</p>
        ) : (
          <div className="grid min-h-0 flex-1 overflow-auto lg:grid-cols-2">
            <Form action={sendFollowUp} className="space-y-3 p-5">
              <input type="hidden" name="key" value={id} />
              <input type="hidden" name="status" value={status} />
              <input type="hidden" name="last" value={last} />
              <label className="block text-xs font-semibold">
                To
                <select name="to" className="input mt-1 w-full" value={to ?? mail.to} onChange={(e) => setTo(e.target.value)} required>
                  <option value="">Choose who gets it</option>
                  {mail.people.map((p) => <option key={p.email} value={p.email}>{p.name} ({p.email})</option>)}
                </select>
              </label>
              <p className="text-xs text-muted">In CC: {mail.cc.join(", ")}</p>
              <label className="block text-xs font-semibold">
                Message
                <textarea name="message" className="input mt-1 h-52 w-full font-normal leading-relaxed" maxLength={props.max} value={message ?? mail.message} onChange={(e) => setMessage(e.target.value)} required />
              </label>
              <p className="text-xs text-muted">Sent from the system. Replies come to you.</p>
              <Submit pending="Sending…">Send email</Submit>
            </Form>
            <div className="border-t border-ice2 bg-[#F5F7FC] lg:border-t-0 lg:border-l">
              <p className="px-5 pt-4 text-xs text-muted">Preview · <b className="text-ink">{mail.subject}</b></p>
              <iframe title="Email preview" srcDoc={mail.html.replace("cid:meska-logo", `${window.location.origin}/brand/logo-horizontal-white-text.png`)} className="h-[60vh] w-full border-0" sandbox="allow-same-origin" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
