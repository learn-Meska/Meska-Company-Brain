"use client";

import { createBrowserClient } from "@supabase/ssr";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { b2cFileLink, createB2CUpload, deleteB2CFile, recordB2CFile } from "@/app/(app)/b2c/actions";
import { AUDIO_MAX_BYTES, checkAudioFile, checkFile } from "@/lib/files";

const OFFLINE = { error: "That didn't go through. Check your connection and try again." };
type Msg = { error?: string; ok?: string } | null;
const Note = ({ m }: { m: Msg }) => (m?.error ? <p className="mt-1 text-xs text-bad">{m.error}</p> : m?.ok ? <p className="mt-1 text-xs text-good">{m.ok}</p> : null);

// Uploads content or audio to a B2C session, straight from the browser to storage.
export function B2CFileUploader({ sessionId, kind }: { sessionId: string; kind: "content" | "audio" }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [m, setM] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setM(null);
    const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
    try {
      for (const file of Array.from(files)) {
        const bad =
          kind === "audio"
            ? (checkAudioFile(file.name) ?? (file.size > AUDIO_MAX_BYTES ? `${file.name}: the audio must be under 500 MB. Compress it or split it into parts.` : null))
            : checkFile(file.name);
        if (bad) {
          setM({ error: bad });
          break;
        }
        const u = await createB2CUpload(sessionId, kind, file.name);
        if ("error" in u) {
          setM({ error: u.error });
          break;
        }
        const { error } = await sb.storage.from("materials").uploadToSignedUrl(u.path, u.token, file);
        if (error) {
          setM({ error: `${file.name}: ${error.message}` });
          break;
        }
        const r = await recordB2CFile(sessionId, kind, u.path, file.name, file.size);
        setM(r);
        if ("error" in r) break;
      }
    } catch {
      setM(OFFLINE);
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    router.refresh();
  }
  return (
    <div>
      <label className="btn-ghost btn-sm cursor-pointer">
        {busy ? "Uploading…" : kind === "audio" ? "+ Upload audio" : "+ Upload content"}
        <input
          ref={input}
          type="file"
          multiple
          className="hidden"
          disabled={busy}
          accept={kind === "audio" ? ".mp3,.m4a,.wav,audio/*" : undefined}
          onChange={(e) => upload(e.target.files)}
        />
      </label>
      <Note m={m} />
    </div>
  );
}

export function B2CFileDownload({ id, name }: { id: string; name: string }) {
  const [err, setErr] = useState("");
  return (
    <button
      className="text-left text-sm font-medium text-blue hover:underline"
      onClick={async () => {
        setErr("");
        const r = await b2cFileLink(id).catch(() => OFFLINE);
        if ("url" in r) window.location.href = r.url;
        else setErr(r.error ?? "Couldn't download.");
      }}
    >
      ⬇ {name}
      {err && <span className="ml-2 text-xs text-bad">{err}</span>}
    </button>
  );
}

export function B2CFileRemove({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  return (
    <span>
      <button
        className="text-xs text-bad hover:underline"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`Remove ${name}?`)) return;
          start(async () => {
            const fd = new FormData();
            fd.set("id", id);
            const r = await deleteB2CFile(fd).catch(() => OFFLINE);
            if ("error" in r && r.error) setErr(r.error);
            else router.refresh();
          });
        }}
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {err && <span className="ml-2 text-xs text-bad">{err}</span>}
    </span>
  );
}
