"use client";

import { createBrowserClient } from "@supabase/ssr";
import { useState } from "react";
import { createFeatureImageUpload, sendFeatureRequest } from "@/app/(app)/feature-requests/actions";
import { Form, Submit } from "@/components/form";
import { AREAS, imageExt, KINDS, MAX_IMAGE_BYTES, MAX_IMAGES, MAX_TEXT, MAX_TITLE, type Area, type Kind } from "@/lib/feature-request";

type Img = { path: string; name: string };
const HINT: Record<Kind, string> = { idea: "What would you like to be able to do, and how would it help?", problem: "What happened, where, and what did you expect instead?" };

// Name and role come from the login, so the form only asks what the request is.
export function FeatureRequestForm({ name, role, area }: { name: string; role: string; area: Area }) {
  const [kind, setKind] = useState<Kind>("idea");
  const [images, setImages] = useState<Img[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function add(files: FileList | null, input: HTMLInputElement) {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
    let room = MAX_IMAGES - images.length;
    try {
      for (const file of Array.from(files)) {
        const bad = room <= 0 ? `Add up to ${MAX_IMAGES} images.` : !imageExt(file.name) ? `${file.name}: add a PNG, JPG or WebP image.` : file.size > MAX_IMAGE_BYTES ? `${file.name}: the image must be under 10 MB.` : "";
        if (bad) {
          setError(bad);
          break;
        }
        const u = await createFeatureImageUpload(file.name);
        if (!("path" in u) || !u.path) {
          setError(u.error ?? "Couldn't upload the image.");
          break;
        }
        const { error: e } = await sb.storage.from("feature-requests").uploadToSignedUrl(u.path, u.token, file);
        if (e) {
          setError(`${file.name}: ${e.message}`);
          break;
        }
        const path = u.path;
        setImages((l) => [...l, { path, name: file.name }]);
        room--;
      }
    } catch {
      setError("That didn't go through. Check your connection and try again.");
    }
    setBusy(false);
    input.value = "";
  }

  return (
    <Form
      reset
      className="card space-y-4"
      action={async (fd) => {
        const r = await sendFeatureRequest(fd);
        if (!("error" in r)) {
          setImages([]);
          setKind("idea");
        }
        return r;
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="h2">Send a request</h2>
        <p className="text-xs text-muted">
          From <b className="text-ink">{name}</b> · {role}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset>
          <legend className="label">What is it?</legend>
          <div className="flex gap-2">
            {(Object.keys(KINDS) as Kind[]).map((k) => (
              <label key={k} className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium ${kind === k ? "border-blue bg-ice2 text-royal" : "border-line text-ink"}`}>
                <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="accent-blue" />
                {KINDS[k]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="label">Related to</span>
          <select name="area" defaultValue={area} className="input">
            {(Object.keys(AREAS) as Area[]).map((a) => (
              <option key={a} value={a}>
                {AREAS[a]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className="label">Title</span>
        <input name="title" className="input" required minLength={4} maxLength={MAX_TITLE} placeholder="In a few words" dir="auto" />
      </label>
      <label className="block">
        <span className="label">Description</span>
        <textarea name="description" className="input" rows={4} required minLength={10} maxLength={MAX_TEXT} placeholder={HINT[kind]} dir="auto" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {images.map((i) => (
          <span key={i.path} className="chip gap-2">
            <input type="hidden" name="image" value={i.path} />
            <span className="max-w-40 truncate">{i.name}</span>
            <button type="button" aria-label={`Remove ${i.name}`} onClick={() => setImages((l) => l.filter((x) => x.path !== i.path))}>
              ✕
            </button>
          </span>
        ))}
        {images.length < MAX_IMAGES && (
          <label className="btn-quiet btn-sm cursor-pointer">
            {busy ? "Uploading…" : "+ Add a screenshot (optional)"}
            <input type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only" disabled={busy} onChange={(e) => add(e.target.files, e.currentTarget)} />
          </label>
        )}
      </div>
      {error && <p className="rounded-xl bg-bad-bg px-3 py-2 text-sm text-bad">{error}</p>}
      {busy ? (
        <button type="button" className="btn" disabled>
          Uploading…
        </button>
      ) : (
        <Submit pending="Sending…">Send request</Submit>
      )}
    </Form>
  );
}
