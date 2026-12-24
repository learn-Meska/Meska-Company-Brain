"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { OPENS_BEFORE_MIN, type RecordKind } from "@/lib/recording";
import { IDLE, SessionRecorder } from "@/lib/session-recorder";

const at = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
const length = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
};

// The clock, once a second; 0 until the page is running in the browser.
const tick = (f: () => void) => { const t = setInterval(f, 1000); return () => clearInterval(t); };
const useNow = () => useSyncExternalStore(tick, () => Math.floor(Date.now() / 1000) * 1000, () => 0);

// Shown to the session's assigned trainer and to admins. The audio should hold the trainer's voice only, so the trainer
// (`own`) records just their microphone; the computer's sound, with everyone on Zoom, is offered to an admin only. The Start button appears 10 minutes before the session.
export function RecordSession({ kind, id, opens, ends, closes, own }: { kind: RecordKind; id: string; opens: number; ends: number; closes: number; own: boolean }) {
  const [rec] = useState(() => new SessionRecorder(kind, id, ends));
  const s = useSyncExternalStore(rec.subscribe, rec.snapshot, () => IDLE);
  const now = useNow();
  useEffect(() => rec.open(), [rec]);
  const open = now >= opens && now < closes;
  if (!now || (!s.on && !s.waiting && !s.sent && now >= closes)) return null;
  return (
    <section className={`ds-card p-5 ${s.on ? "border-2 border-bad" : ""}`} aria-label="Record this session">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold text-ds-heading">
            {s.on && <i className="h-3 w-3 animate-pulse rounded-full bg-bad" aria-hidden />}
            {s.on ? <>Recording <span className="tabular-nums">{length(now - s.since)}</span></> : "Record this session"}
          </h2>
          <p className="mt-1 text-sm text-ds-text">
            {s.on
              ? "Keep this page and the laptop open. You can use other tabs and apps."
              : now < opens
                ? `The Start button appears here at ${at(opens)}, ${OPENS_BEFORE_MIN} minutes before the session.`
                : open
                  ? `Connect the microphone to the laptop and tell the participants the session is recorded. The audio is added to this session on its own.${own ? " Online session? Wear headphones, so only your voice is recorded." : ""}`
                  : "The recording time for this session has ended."}
          </p>
        </div>
        {s.on ? (
          <button className="btn-danger" onClick={() => rec.stop()}>Stop recording</button>
        ) : open && s.ready ? (
          <div className="flex flex-wrap items-center gap-2">
            {s.resuming && <button className="btn-quiet" onClick={() => rec.callOff()}>Don&apos;t resume</button>}
            <button className="btn" disabled={s.busy} onClick={() => void rec.start()}>{s.busy && s.resuming ? "Resuming…" : s.busy ? (s.sound ? "Choose what to share…" : "Allow the microphone…") : s.problem || (s.waiting && !s.stopped) ? "Resume recording" : s.sent || s.waiting ? "Record more" : "Start recording"}</button>
          </div>
        ) : null}
      </div>
      {open && !s.ready && <p className="mt-3 text-sm text-warn">This session is open in another tab. Record from that tab, or close it.</p>}
      {(s.on || open) && s.mics.length > 0 && (
        <label className="mt-4 flex flex-wrap items-center gap-2 text-sm text-ds-text">
          Microphone
          <select className="input w-auto max-w-full" value={s.mic} disabled={s.busy} onChange={(e) => void rec.chooseMic(e.target.value)}>
            {s.mics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
      )}
      {(!own || s.sound) && (s.on || (open && s.ready)) && "getDisplayMedia" in (navigator.mediaDevices ?? {}) && (
        <div className="mt-3 text-sm text-ds-text">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={s.sound} disabled={s.busy} onChange={(e) => void rec.chooseSound(e.target.checked)} />
            <span>Also record the computer&apos;s sound: the trainer and everyone else on Zoom. For the trainer&apos;s voice only, the trainer should record from their own laptop.</span>
          </label>
          {s.sound && !s.on && <p className="mt-1 pl-6">After you press the button, choose <b>Entire screen</b> and turn on the switch that shares the audio. Only the sound is recorded, not the screen. Wear headphones so voices aren&apos;t recorded twice.</p>}
        </div>
      )}
      {s.on && (
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-ds-subtle" role="meter" aria-label="Sound level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.level * 100)}>
          <div className="h-full rounded-full bg-good transition-[width] duration-150" style={{ width: `${s.level * 100}%` }} />
        </div>
      )}
      {s.quiet && <p className="mt-2 text-sm text-warn" role="alert">No sound is coming in. Check that the microphone is on, or choose another one above.</p>}
      {s.on && s.resumedAt > 0 && (
        <p className="mt-3 rounded-lg bg-ds-subtle p-3 text-sm text-ds-heading" role="alert">
          <b>Recording again since {at(s.resumedAt)}.</b> It had stopped, so it started again on its own. If the session is over, press Stop recording.
        </p>
      )}
      {s.problem && <p className="mt-3 text-sm text-bad" role="alert">{s.problem}</p>}
      {(s.waiting > 0 || s.sent > 0) && (
        <p className="mt-3 text-sm text-ds-text" aria-live="polite">
          {s.waiting > 0
            ? s.uploadError
              ? <>Not in the system yet: {s.uploadError} It tries again on its own while this page is open. <button className="text-blue hover:underline" onClick={() => void rec.download()}>Save a copy on this laptop</button></>
              : "Saving the audio on this session… Keep this page open."
            : s.on
              ? "The audio recorded so far is saved on this session."
              : <span className="font-medium text-good">✓ Saved. The recording is on this session, under its files.</span>}
        </p>
      )}
    </section>
  );
}
