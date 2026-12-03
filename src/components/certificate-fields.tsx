"use client";

import { createBrowserClient } from "@supabase/ssr";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { createLogoUpload, removeLogo, saveCertificateNames, saveCertificateWording, saveLogo } from "@/app/(app)/bookings/certificate-actions";
import { Form, Submit } from "@/components/form";
import { MAX_LINE, MAX_NAMES, cleanNames, namesFromCsv } from "@/lib/certificate";
import { parseCsv } from "@/lib/deal";

type Msg = { error?: string; ok?: string } | null;
const OFFLINE = { error: "That didn't go through. Check your connection and try again." };

function Note({ m }: { m: Msg }) {
  if (m?.error) return <p className="rounded-lg bg-bad-bg px-3 py-2 text-xs text-bad">{m.error}</p>;
  if (m?.ok) return <p className="rounded-lg bg-good-bg px-3 py-2 text-xs text-good">{m.ok}</p>;
  return null;
}

// The client's logo, top right of every certificate: uploaded, or pasted (Ctrl+V / ⌘V) into the box. A logo that
// wouldn't show on the navy is put on the certificates in white.
export function CertificateLogo({ bookingId, logo }: { bookingId: string; logo: { name: string; url: string | null; whitened: boolean } | null }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [m, setM] = useState<Msg>(null);

  async function upload(file: File | undefined) {
    if (!file) return;
    setM(null);
    if (!["image/png", "image/jpeg"].includes(file.type)) setM({ error: "Use a PNG or JPG logo." });
    else if (file.size > 5 * 1024 * 1024) setM({ error: "The logo must be under 5 MB." });
    else {
      setBusy(true);
      try {
        const u = await createLogoUpload(bookingId, file.name);
        if ("error" in u && u.error) setM({ error: u.error });
        else {
          const { path, token } = u as { path: string; token: string };
          const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
          const { error } = await sb.storage.from("certificates").uploadToSignedUrl(path, token, file, { contentType: file.type });
          const r = error ? { error: error.message } : await saveLogo(bookingId, path, file.name);
          setM(r);
          if (!r.error) router.refresh();
        }
      } catch {
        setM(OFFLINE);
      }
      setBusy(false);
    }
    if (input.current) input.current.value = "";
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Client logo</h3>
      {logo ? (
        <div className="flex items-center gap-3 rounded-lg bg-[#0B1A4A] p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL, not a static asset */}
          {logo.url && <img src={logo.url} alt={logo.name} className="max-h-14 max-w-40 object-contain" />}
          <span className="truncate text-xs text-white/80">{logo.name}</span>
        </div>
      ) : (
        <p className="text-sm text-muted">Not added yet. It goes top right, on the navy background.</p>
      )}
      {logo?.whitened && <p className="text-xs text-muted">Shown in white on the certificates, because the original wouldn&apos;t stand out on the navy.</p>}
      <div
        tabIndex={0}
        role="button"
        aria-label="Paste the logo here"
        className={`rounded-lg border border-dashed border-line px-3 py-3 text-center text-xs text-muted outline-none focus:border-ds-primary focus:text-ink ${busy ? "pointer-events-none opacity-70" : ""}`}
        onPaste={(e) => {
          const item = [...e.clipboardData.items].find((i) => i.kind === "file" && i.type.startsWith("image/"));
          const file = item?.getAsFile();
          if (file) {
            e.preventDefault();
            upload(new File([file], file.name && file.name !== "image.png" ? file.name : "pasted-logo.png", { type: file.type }));
          } else setM({ error: "There's no picture on the clipboard. Copy the logo itself (right-click it → Copy image), then paste." });
        }}
      >
        {busy ? "Uploading…" : "Click here, then paste the logo (Ctrl+V / ⌘V)"}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className={`ds-btn ds-btn-outline cursor-pointer ${busy ? "pointer-events-none opacity-70" : ""}`}>
          {busy ? "Uploading…" : logo ? "Replace logo" : "Upload logo"}
          <input ref={input} type="file" accept="image/png,image/jpeg" className="sr-only" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
        </label>
        {logo && (
          <button
            type="button"
            className="text-xs font-medium text-bad hover:underline"
            disabled={busy}
            onClick={async () => {
              if (!window.confirm("Remove the client's logo?")) return;
              setBusy(true);
              const r = await removeLogo(bookingId).catch(() => OFFLINE);
              setBusy(false);
              setM(r);
              if (!r.error) router.refresh();
            }}
          >
            Remove
          </button>
        )}
      </div>
      <Note m={m} />
    </div>
  );
}

// Attendee names of a training without a deal: typed one per line, or read from a CSV (its "name" column).
export function CertificateNames({ bookingId, names, allowEmpty = false }: { bookingId: string; names: string[]; allowEmpty?: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(names.join("\n"));
  const [busy, setBusy] = useState(false);
  const [m, setM] = useState<Msg>(null);
  const input = useRef<HTMLInputElement>(null);
  const count = cleanNames(text.split(/\r?\n/)).length;

  return (
    <div className="space-y-2">
      <textarea
        className="input min-h-32 w-full text-sm"
        placeholder={"Paste the names here, one per line (e.g. copied from Excel). Capitals are fixed for you."}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn"
          disabled={busy || count > MAX_NAMES || (!count && !allowEmpty)}
          onClick={async () => {
            setBusy(true);
            setM(null);
            const r = await saveCertificateNames(bookingId, text.split(/\r?\n/)).catch(() => OFFLINE);
            setBusy(false);
            setM(r);
            if (!r.error) router.refresh();
          }}
        >
          {busy ? "Saving…" : !count && allowEmpty ? "Use the participant list" : `Save ${count} name${count === 1 ? "" : "s"}`}
        </button>
        <label className="cursor-pointer text-xs font-medium text-ds-primary hover:underline">
          Fill from a CSV file
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                const list = namesFromCsv(parseCsv(await f.text()));
                if (list.length) {
                  setText(list.join("\n"));
                  setM({ ok: `${list.length} names read from ${f.name}. Check them, then save.` });
                } else setM({ error: `${f.name} has no names.` });
              }
              if (input.current) input.current.value = "";
            }}
          />
        </label>
      </div>
      <Note m={m} />
    </div>
  );
}

// This training's two lines under the name; empty uses the default. {days} and {date} are filled in.
export function CertificateWording({
  bookingId,
  line1,
  line2,
  defaults,
  preview,
}: {
  bookingId: string;
  line1: string;
  line2: string;
  defaults: { line1: string; line2: string };
  preview: { line1: string; line2: string };
}) {
  const custom = !!(line1 || line2);
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Wording under the name</h3>
      <div className="rounded-lg bg-[#0B1A4A] px-4 py-3 text-center text-sm font-semibold text-white">
        <p>{preview.line1}</p>
        <p>{preview.line2}</p>
      </div>
      <details open={custom}>
        <summary className="cursor-pointer text-xs font-medium text-ds-primary">Change the wording for this training</summary>
        <Form action={saveCertificateWording.bind(null, bookingId)} className="mt-2 space-y-2">
          <input name="line1" className="input w-full text-sm" maxLength={MAX_LINE} defaultValue={line1} placeholder={defaults.line1} />
          <input name="line2" className="input w-full text-sm" maxLength={MAX_LINE} defaultValue={line2} placeholder={defaults.line2} />
          <p className="text-xs text-muted">
            Use <code>{"{days}"}</code> for the number of days and <code>{"{date}"}</code> for the last day&apos;s date. Leave a line empty to use the default.
          </p>
          <div className="flex flex-wrap gap-2">
            <Submit>Save wording</Submit>
            {custom && (
              <button type="submit" name="reset" value="1" className="ds-btn ds-btn-outline">
                Use the default
              </button>
            )}
          </div>
        </Form>
      </details>
    </div>
  );
}
