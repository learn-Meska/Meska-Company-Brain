"use client";

import { createRecordingUpload, saveRecording } from "@/app/(app)/me/recording-actions";
import { recordingExt, recordingName, wasAsleep, type RecordKind } from "./recording";
import { uploadResumable } from "./resumable-upload";

// Records the microphone on a session's page and sends it to the system while the session runs.
// The recording is cut into parts, each a complete file. Every few seconds the sound is also written to the browser's
// own storage, so a part cut short by sleep, a crash or a closed page is still there, and is sent when the page opens again.
const PART_MS = 15 * 60_000;
const PIECE_MS = 5_000;
const RETRY_MS = 20_000;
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
  problem: string | null; // why it stopped or couldn't start
  waiting: number; // parts not yet in the system
  sent: number;
  uploadError: string | null;
};
export const IDLE: RecorderState = { ready: false, on: false, busy: false, since: 0, level: 0, quiet: false, mic: "", mics: [], problem: null, waiting: 0, sent: 0, uploadError: null };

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

const micProblem = (e: unknown) => {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError") return "The browser isn't allowed to use the microphone. Allow it from the icon beside the address bar, then press Start again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found. Connect it to the laptop, then press Start again.";
  if (name === "NotReadableError") return "Another app is holding the microphone. Close it, then press Start again.";
  return "The recording couldn't start. Check the microphone, then press Start again.";
};

export class SessionRecorder {
  private state = IDLE;
  private listeners = new Set<() => void>();
  private key: string;
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private part: Part | null = null;
  private lastPiece = 0;
  private audio: AudioContext | null = null;
  private meter: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private sending = false;
  private writes = new Map<string, Promise<unknown>>(); // sound still being written, by part
  private closers: (() => void)[] = [];
  private lock: WakeLockSentinel | null = null;

  constructor(private kind: RecordKind, private id: string) {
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
      this.set({ ready: true });
      void this.listMics();
      void this.send();
      return new Promise<void>((done) => gone.signal.addEventListener("abort", () => done()));
    }).catch(() => {});
    const on = (t: EventTarget, name: string, f: (e: Event) => void, o?: boolean) => { t.addEventListener(name, f, o); this.closers.push(() => t.removeEventListener(name, f, o)); };
    on(window, "online", () => void this.send());
    on(document, "visibilitychange", () => { if (document.visibilityState === "visible") { this.checkAwake(); if (this.state.on) void this.keepScreenOn(); } });
    on(window, "beforeunload", (e) => { if (this.state.on || this.state.waiting) e.preventDefault(); });
    // While recording, a link on this page opens in a new tab: leaving the page would stop the recording.
    on(document, "click", (e) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!this.state.on || !a || a.target === "_blank" || a.hasAttribute("download") || !/^https?:/.test(a.href)) return;
      e.preventDefault();
      e.stopPropagation();
      window.open(a.href, "_blank", "noopener");
    }, true);
    if (navigator.mediaDevices) on(navigator.mediaDevices, "devicechange", () => void this.listMics());
    return () => {
      this.halt(null);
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

  async chooseMic(id: string) {
    localStorage.setItem(MIC_KEY, id);
    const again = this.state.on;
    if (again) this.halt(null);
    this.set({ mic: id });
    if (again) await this.start();
  }

  async start() {
    if (this.state.on || this.state.busy || !this.state.ready) return;
    this.set({ busy: true, problem: null });
    try {
      if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") {
        this.set({ busy: false, problem: "This browser can't record. Open the page in Chrome." });
        return;
      }
      const sound = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...sound, ...(this.state.mic ? { deviceId: { ideal: this.state.mic } } : {}) } });
      if (!this.state.ready) { stream.getTracks().forEach((t) => t.stop()); return; } // the page closed meanwhile
      this.stream = stream;
      const track = stream.getAudioTracks()[0];
      track.onended = () => this.halt("The microphone was disconnected, so the recording stopped. Check it, then press Resume recording.");
      const used = track.getSettings().deviceId;
      if (used) this.state = { ...this.state, mic: used };
      this.newPart();
      this.listen(stream);
      this.set({ on: true, busy: false, since: Date.now(), quiet: false });
      void this.listMics();
      void this.keepScreenOn();
    } catch (e) {
      this.release();
      this.set({ busy: false, on: false, problem: micProblem(e) });
    }
  }

  stop() { this.halt(null); }

  // Starts the next part. It starts before the last one ends, so no words are lost between them.
  private newPart() {
    const mime = ["audio/webm;codecs=opus", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(this.stream!, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 48_000 });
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
    rec.onerror = () => { if (this.rec === rec) this.halt("The recording stopped unexpectedly. Press Resume recording to continue."); };
    rec.onstop = () => {
      if (this.rec === rec) this.halt("The recording stopped unexpectedly. Press Resume recording to continue.");
      void this.writes.get(part.id)?.then(() => { this.writes.delete(part.id); void this.send(); });
    };
    rec.start(PIECE_MS);
    this.rec = rec;
    this.part = part;
    this.lastPiece = Date.now();
  }

  private slept() { this.halt("The laptop went to sleep, so the recording stopped. What was recorded before that is saved. Press Resume recording to continue."); }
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
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.stream = null;
    if (this.meter) clearInterval(this.meter);
    this.meter = null;
    void this.audio?.close().catch(() => {});
    this.audio = null;
    void this.lock?.release().catch(() => {});
    this.lock = null;
  }

  // The sound meter, and the check that the laptop hasn't slept.
  private listen(stream: MediaStream) {
    this.audio = new AudioContext();
    const a = this.audio.createAnalyser();
    a.fftSize = 2048;
    this.audio.createMediaStreamSource(stream).connect(a);
    const buf = new Float32Array(a.fftSize);
    let heard = Date.now();
    this.meter = setInterval(() => {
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
          this.set({ uploadError: error });
          this.retry = setTimeout(() => void this.send(), RETRY_MS);
          break;
        }
        this.set({ uploadError: null });
      }
    } catch {
      this.retry = setTimeout(() => void this.send(), RETRY_MS);
    }
    this.sending = false;
  }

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
      return "No connection right now.";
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
