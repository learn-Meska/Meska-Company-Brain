"use client";

import { createRecordingUpload, saveRecording } from "@/app/(app)/me/recording-actions";
import { recordingExt, recordingName, resumesItself, wasAsleep, type RecordKind } from "./recording";
import { uploadResumable } from "./resumable-upload";

// Records the microphone, and the laptop's own sound when asked, on a session's page and sends it to the system while the session runs.
// The recording is cut into parts, each a complete file. Every few seconds the sound is also written to the browser's
// own storage, so a part cut short by sleep, a crash or a closed page is still there, and is sent when the page opens again.
const PART_MS = 15 * 60_000;
const PIECE_MS = 5_000;
// Wi-Fi often needs a few seconds after the laptop wakes, so the first tries come quickly.
const RETRY_MS = [2_000, 4_000, 8_000, 15_000];
// After sleep a USB or Bluetooth microphone can take a while to come back.
const RESUME_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const MIC_KEY = "meska-recording-mic";

type Part = { id: string; session: string; from: number; to: number; mime: string; path?: string };
export type RecorderState = {
  ready: boolean; // this tab holds the recorder of this session
  on: boolean;
  busy: boolean;
  since: number; // when the current stretch started
  level: number; // 0..1
  quiet: boolean; // nothing heard for a while
  mic: string;
  mics: { id: string; label: string }[];
  stopped: boolean; // the trainer pressed Stop
  sound: boolean; // also record what the laptop plays
  problem: string | null; // why it stopped or couldn't start
  resuming: boolean; // it stopped by accident and is trying to start again by itself
  resumedAt: number; // when it last started again by itself, 0 if it didn't
  waiting: number; // parts not yet in the system
  sent: number;
  uploadError: string | null;
};
export const IDLE: RecorderState = { ready: false, on: false, busy: false, since: 0, level: 0, quiet: false, mic: "", mics: [], stopped: false, sound: false, problem: null, resuming: false, resumedAt: 0, waiting: 0, sent: 0, uploadError: null };

/* ---------- The browser's own storage ---------- */
const wrap = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let opened: Promise<IDBDatabase> | null = null;
function store() {
  return (opened ??= new Promise((ok, no) => {
    const r = indexedDB.open("meska-recordings", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("parts", { keyPath: "id" });
      r.result.createObjectStore("pieces", { autoIncrement: true }).createIndex("part", "part");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
}
const putPart = async (p: Part) => { await wrap((await store()).transaction("parts", "readwrite").objectStore("parts").put(p)); };
const partsOf = async (session: string) => ((await wrap((await store()).transaction("parts").objectStore("parts").getAll())) as Part[]).filter((p) => p.session === session).sort((a, b) => a.from - b.from);
const addPiece = async (part: string, blob: Blob) => { await wrap((await store()).transaction("pieces", "readwrite").objectStore("pieces").add({ part, blob })); };
const soundOf = async (p: Part) => new Blob(((await wrap((await store()).transaction("pieces").objectStore("pieces").index("part").getAll(p.id))) as { blob: Blob }[]).map((x) => x.blob), { type: p.mime.split(";")[0] });
async function dropPart(id: string) {
  const t = (await store()).transaction(["parts", "pieces"], "readwrite");
  t.objectStore("parts").delete(id);
  const keys = await wrap(t.objectStore("pieces").index("part").getAllKeys(id));
  for (const k of keys) t.objectStore("pieces").delete(k);
}

const OFFLINE = "No connection right now.";

const micProblem = (e: unknown) => {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError") return "The browser isn't allowed to use the microphone. Allow it from the icon beside the address bar, then try again.";
  if (name === "OverconstrainedError") return "The chosen microphone couldn't be used. Reconnect it, or choose another one.";
  if (name === "NotFoundError") return "No microphone was found. Connect it to the laptop, then try again.";
  if (name === "NotReadableError") return "The microphone couldn't be opened. Close other apps that use it or reconnect it, then try again.";
  return "The microphone couldn't be opened. Check it, then try again.";
};

class NoSound extends Error {}
const soundProblem = (e: unknown) => {
  if (e instanceof NoSound) return "The computer's sound wasn't included. Try again: choose Entire screen and turn on the switch that shares the audio.";
  if (e instanceof DOMException && e.name === "NotAllowedError" && /system/i.test(e.message)) return "The Mac doesn't let the browser record the computer's sound. Allow it in System Settings, Privacy & Security, Screen & System Audio Recording, then reopen the browser.";
  return "The computer's sound wasn't shared. Try again, or untick the box to record the microphone only.";
};

const end = (s: MediaStream) => s.getTracks().forEach((t) => { t.onended = null; t.stop(); });

export class SessionRecorder {
  private state = IDLE;
  private listeners = new Set<() => void>();
  private key: string;
  private stream: MediaStream | null = null;
  private sound: MediaStream | null = null; // the shared screen, for its sound
  private source: MediaStream | null = null; // what is recorded: the microphone, or both mixed
  private rec: MediaRecorder | null = null;
  private part: Part | null = null;
  private lastPiece = 0;
  private audio: AudioContext | null = null;
  private meter: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private why = ""; // what stopped it, while it tries to start again
  private sending = false;
  private failures = 0;
  private writes = new Map<string, Promise<unknown>>(); // sound still being written, by part
  private closers: (() => void)[] = [];
  private lock: WakeLockSentinel | null = null;

  constructor(private kind: RecordKind, private id: string, private ends: number) {
    this.key = `${kind}:${id}`;
  }

  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  snapshot = () => this.state;
  private set(p: Partial<RecorderState>) { this.state = { ...this.state, ...p }; this.listeners.forEach((f) => f()); }

  // Called when the page opens; returns the clean-up for when it closes.
  open() {
    const gone = new AbortController();
    // One tab at a time per session, so two tabs never record or send the same thing.
    void navigator.locks.request(`meska-recording:${this.key}`, { signal: gone.signal }, () => {
      this.set({ ready: true, sound: !!sessionStorage.getItem(`meska-recording-sound:${this.key}`) });
      void this.listMics();
      void this.send();
      return new Promise<void>((done) => gone.signal.addEventListener("abort", () => done()));
    }).catch(() => {});
    const on = (t: EventTarget, name: string, f: (e: Event) => void, o?: boolean) => { t.addEventListener(name, f, o); this.closers.push(() => t.removeEventListener(name, f, o)); };
    on(window, "online", () => void this.send());
    on(document, "visibilitychange", () => { if (document.visibilityState === "visible") { this.checkAwake(); if (this.state.on) void this.keepScreenOn(); this.resumeSoon(); void this.send(); } });
    on(window, "beforeunload", (e) => { if (this.state.on || this.state.waiting) e.preventDefault(); });
    // While recording, a link on this page opens in a new tab: leaving the page would stop the recording.
    on(document, "click", (e) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!this.state.on || !a || a.target === "_blank" || a.hasAttribute("download") || !/^https?:/.test(a.href)) return;
      e.preventDefault();
      e.stopPropagation();
      window.open(a.href, "_blank", "noopener");
    }, true);
    if (navigator.mediaDevices) on(navigator.mediaDevices, "devicechange", () => { void this.listMics(); this.resumeSoon(); });
    return () => {
      this.halt(null);
      this.dontResume();
      if (this.retry) clearTimeout(this.retry);
      this.closers.splice(0).forEach((f) => f());
      gone.abort();
      this.set({ ready: false });
    };
  }

  private async listMics() {
    const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];
    const mics = all.filter((d) => d.kind === "audioinput" && d.label && d.deviceId !== "communications").map((d) => ({ id: d.deviceId, label: d.label }));
    const saved = this.state.mic || localStorage.getItem(MIC_KEY) || "";
    this.set({ mics, mic: mics.some((m) => m.id === saved) ? saved : (mics[0]?.id ?? "") });
  }

  // While recording, the new microphone is opened first: if it can't be, the recording carries on with the old one.
  async chooseMic(id: string) {
    if (this.state.busy) return;
    if (!this.state.on) {
      localStorage.setItem(MIC_KEY, id);
      this.set({ mic: id, problem: null });
      return;
    }
    this.set({ busy: true, problem: null });
    try {
      const stream = await this.openMic(id);
      if (!this.state.on) { end(stream); this.set({ busy: false }); return; } // stopped meanwhile
      this.swap(stream, this.sound);
      localStorage.setItem(MIC_KEY, id);
      this.set({ busy: false, mic: id, quiet: false });
    } catch (e) {
      this.set({ busy: false, problem: `${micProblem(e)} Still recording with the previous one.` });
    }
  }

  // Also record what the laptop plays, e.g. the other people on Zoom.
  async chooseSound(want: boolean) {
    if (this.state.busy) return;
    if (!this.state.on) { this.keepSound(want); this.set({ problem: null }); return; }
    if (!want) { this.keepSound(false); this.swap(this.stream!, null); return; }
    this.set({ busy: true, problem: null });
    try {
      const sound = await this.openSound();
      if (!this.state.on) { end(sound); this.set({ busy: false }); return; }
      this.keepSound(true);
      this.swap(this.stream!, sound);
      this.set({ busy: false, quiet: false });
    } catch (e) {
      this.set({ busy: false, problem: `${soundProblem(e)} Still recording the microphone.` });
    }
  }

  // Remembered for this tab, so Resume after a reload asks for the sound again.
  private keepSound(sound: boolean) {
    if (sound) sessionStorage.setItem(`meska-recording-sound:${this.key}`, "1");
    else sessionStorage.removeItem(`meska-recording-sound:${this.key}`);
    this.set({ sound });
  }

  // "exact": the browser must use the chosen microphone or fail. As a mere preference, Chrome could quietly pick the
  // built-in one when it matched the other settings better.
  private openMic(id: string) {
    return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true, ...(id ? { deviceId: { exact: id } } : {}) } });
  }

  // The browser only gives the laptop's sound together with a shared screen. The picture is never recorded or sent.
  private async openSound() {
    const options = { video: { displaySurface: "monitor", frameRate: 1 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: "include", windowAudio: "system", monitorTypeSurfaces: "include" };
    const s = await navigator.mediaDevices.getDisplayMedia(options as DisplayMediaStreamOptions);
    if (s.getAudioTracks().length) return s;
    end(s);
    throw new NoSound();
  }

  private soundLost() {
    this.checkAwake();
    if (!this.state.on || !this.stream) return; // it was a sleep
    this.keepSound(false);
    this.swap(this.stream, null);
    this.set({ problem: "The computer's sound is no longer shared, so only the microphone is recorded now. Tick the box to share it again." });
  }

  private use(stream: MediaStream, sound: MediaStream | null) {
    this.stream = stream;
    this.sound = sound;
    this.audio = new AudioContext();
    stream.getAudioTracks()[0].onended = () => { this.checkAwake(); if (this.state.on) this.cut("The microphone was disconnected, so the recording stopped. What was recorded before that is saved."); };
    this.source = stream;
    if (sound) {
      sound.getAudioTracks()[0].onended = () => this.soundLost();
      const mix = this.audio.createMediaStreamDestination();
      this.audio.createMediaStreamSource(stream).connect(mix);
      this.audio.createMediaStreamSource(sound).connect(mix);
      this.source = mix.stream;
    }
    this.newPart();
    this.listen(this.source);
  }

  // Changes what is recorded without a gap: the new part starts before the old one ends.
  private swap(stream: MediaStream, sound: MediaStream | null) {
    const { rec, audio, meter } = this;
    const old = [this.stream, this.sound];
    this.use(stream, sound);
    if (rec && rec.state !== "inactive") rec.stop();
    if (meter) clearInterval(meter);
    void audio?.close().catch(() => {});
    for (const s of old) if (s && s !== stream && s !== sound) end(s);
  }

  // `itself`: after a sleep, without anyone pressing a button.
  async start(itself = false) {
    if (this.state.on || this.state.busy || !this.state.ready) return;
    if (!itself) this.dontResume();
    this.set(itself ? { busy: true } : { busy: true, problem: null });
    let sound: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") {
        this.set({ busy: false, problem: "This browser can't record. Open the page in Chrome." });
        return;
      }
      // first, while the click still counts: the browser only offers sharing right after one
      // (so a recording that starts by itself has the microphone only)
      if (this.state.sound && !itself) {
        try { sound = await this.openSound(); } catch (e) { this.set({ busy: false, problem: soundProblem(e) }); return; }
      }
      const stream = await this.openMic(this.state.mic);
      if (!this.state.ready) { end(stream); if (sound) end(sound); return; } // the page closed meanwhile
      if (itself && !this.state.resuming) { end(stream); this.set({ busy: false }); return; } // called off meanwhile
      const lostSound = itself && this.state.sound;
      if (lostSound) this.keepSound(false);
      this.use(stream, sound);
      const used = stream.getAudioTracks()[0].getSettings().deviceId;
      if (used) this.state = { ...this.state, mic: used };
      this.dontResume();
      this.set({ on: true, stopped: false, busy: false, since: Date.now(), quiet: false, resumedAt: itself ? Date.now() : 0, problem: lostSound ? "Only the microphone is recorded now. Tick the box to add the computer's sound again." : null });
      void this.listMics();
      void this.keepScreenOn();
    } catch (e) {
      if (sound) end(sound);
      this.release();
      const refused = e instanceof DOMException && e.name === "NotAllowedError";
      if (!itself || refused) this.dontResume();
      this.set({ busy: false, on: false, ...(!itself || refused ? { problem: micProblem(e) } : {}) });
      if (itself && !refused) this.tryAgain();
    }
  }

  stop() { this.halt(null); this.dontResume(); this.set({ stopped: true, resumedAt: 0 }); }

  /* Starting again by itself. Only for a recording that was cut short: Stop, or closing the page, calls it off. */
  private cut(why: string) {
    const again = resumesItself(this.ends, Date.now());
    this.why = why;
    this.halt(`${why} ${again ? "It starts again on its own as soon as the microphone is ready." : "Press Resume recording to continue."}`);
    if (!again) return;
    this.tries = 0;
    this.set({ resuming: true });
    this.tryAgain();
  }
  private tryAgain() {
    if (!this.state.resuming) return;
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = setTimeout(() => this.resume(), RESUME_MS[Math.min(this.tries++, RESUME_MS.length - 1)]);
  }
  private resume() {
    if (!this.state.resuming) return;
    // checked at every try: the laptop may have slept again until after the session
    if (!resumesItself(this.ends, Date.now())) { this.dontResume(); this.set({ problem: `${this.why} Press Resume recording to continue.` }); return; }
    if (this.state.busy) this.tryAgain();
    else void this.start(true);
  }
  // A microphone was plugged in or the page is looked at again: no need to wait for the next try.
  private resumeSoon() { if (this.state.resuming) { this.tries = 0; this.tryAgain(); } }
  private dontResume() {
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    if (this.state.resuming) this.set({ resuming: false });
  }
  // The trainer calls it off while it waits.
  callOff() { this.dontResume(); this.set({ stopped: true, problem: null }); }

  // Starts the next part. It starts before the last one ends, so no words are lost between them.
  private newPart() {
    const mime = ["audio/webm;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(this.source!, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 48_000 });
    const part: Part = { id: crypto.randomUUID(), session: this.key, from: Date.now(), to: Date.now(), mime: rec.mimeType || mime || "audio/webm" };
    const write = (f: () => Promise<unknown>) => this.writes.set(part.id, (this.writes.get(part.id) ?? Promise.resolve()).then(f).catch(() => this.set({ problem: "This laptop's storage is full, so the recording may not be saved. Free some space." })));
    write(() => putPart(part));
    rec.ondataavailable = (e) => {
      const now = Date.now();
      const slept = this.rec === rec && wasAsleep(this.lastPiece, now);
      if (this.rec === rec) this.lastPiece = now;
      if (e.data.size) {
        if (!slept) part.to = now;
        write(async () => { await addPiece(part.id, e.data); await putPart({ ...part }); });
      }
      if (slept) return this.slept();
      if (this.rec === rec && now - part.from >= PART_MS) {
        this.newPart();
        rec.stop();
      }
    };
    rec.onerror = () => { if (this.rec === rec) this.cut("The recording stopped unexpectedly. What was recorded before that is saved."); };
    rec.onstop = () => {
      if (this.rec === rec) this.cut("The recording stopped unexpectedly. What was recorded before that is saved.");
      void this.writes.get(part.id)?.then(() => { this.writes.delete(part.id); void this.send(); });
    };
    rec.start(PIECE_MS);
    this.rec = rec;
    this.part = part;
    this.lastPiece = Date.now();
  }

  private slept() { this.cut("The laptop went to sleep, so the recording stopped. What was recorded before that is saved."); }
  private checkAwake() { if (this.state.on && wasAsleep(this.lastPiece, Date.now())) this.slept(); }

  private halt(problem: string | null) {
    const rec = this.rec;
    this.rec = null;
    this.part = null;
    if (rec && rec.state !== "inactive") rec.stop();
    this.release();
    if (this.state.on || problem) this.set({ on: false, busy: false, level: 0, quiet: false, problem });
  }

  private release() {
    if (this.stream) end(this.stream);
    if (this.sound) end(this.sound);
    this.stream = this.sound = this.source = null;
    if (this.meter) clearInterval(this.meter);
    this.meter = null;
    void this.audio?.close().catch(() => {});
    this.audio = null;
    void this.lock?.release().catch(() => {});
    this.lock = null;
  }

  // The sound meter, and the check that the laptop hasn't slept.
  private listen(stream: MediaStream) {
    const audio = this.audio!;
    const a = audio.createAnalyser();
    a.fftSize = 2048;
    audio.createMediaStreamSource(stream).connect(a);
    const buf = new Float32Array(a.fftSize);
    let heard = Date.now();
    this.meter = setInterval(() => {
      if (audio.state !== "running" && audio.state !== "closed") void audio.resume().catch(() => {}); // e.g. after a short sleep
      a.getFloatTimeDomainData(buf);
      const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      if (peak > 0.01) heard = Date.now();
      this.set({ level: Math.min(1, Math.sqrt(peak)), quiet: Date.now() - heard > 30_000 });
      this.checkAwake();
    }, 200);
  }

  private async keepScreenOn() {
    if (this.lock && !this.lock.released) return;
    this.lock = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
    if (!this.state.on) { void this.lock?.release().catch(() => {}); this.lock = null; }
  }

  // Sends every finished part, oldest first, and tries again until each one is in the system.
  async send() {
    if (this.sending || !this.state.ready) return;
    this.sending = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    try {
      for (;;) {
        const list = (await partsOf(this.key)).filter((p) => p.id !== this.part?.id && !this.writes.has(p.id));
        this.set({ waiting: list.length });
        const p = list[0];
        if (!p || !this.state.ready) break;
        const error = await this.sendPart(p);
        if (error) {
          // a short drop fixes itself, so it is only shown after a few tries
          if (++this.failures > 2 || error !== OFFLINE) this.set({ uploadError: error });
          this.later();
          break;
        }
        this.failures = 0;
        this.set({ uploadError: null });
      }
    } catch {
      this.failures++;
      this.later();
    }
    this.sending = false;
  }

  private later() { this.retry = setTimeout(() => void this.send(), RETRY_MS[Math.min(this.failures, RETRY_MS.length) - 1]); }

  private async sendPart(p: Part): Promise<string | null> {
    const sound = await soundOf(p);
    if (!sound.size) { await dropPart(p.id); return null; }
    const ext = recordingExt(p.mime);
    const name = recordingName(p.from, p.to, ext);
    try {
      if (!p.path) {
        const u = await createRecordingUpload(this.kind, this.id, ext);
        if ("error" in u) return u.error;
        const { error } = await uploadResumable("materials", u.path, u.token, new File([sound], name, { type: sound.type }));
        if (error) return error;
        p.path = u.path;
        await putPart(p);
      }
      const r = await saveRecording(this.kind, this.id, p.path, name, sound.size);
      if ("error" in r) return r.error;
    } catch {
      return OFFLINE;
    }
    await dropPart(p.id);
    this.set({ sent: this.state.sent + 1 });
    return null;
  }

  // A copy of what hasn't reached the system yet, for when the upload keeps failing.
  async download() {
    for (const p of (await partsOf(this.key)).filter((x) => x.id !== this.part?.id)) {
      const url = URL.createObjectURL(await soundOf(p));
      const a = document.createElement("a");
      a.href = url;
      a.download = recordingName(p.from, p.to, recordingExt(p.mime));
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  }
}
