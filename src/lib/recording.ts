// Recording a session from the system: who may record and when. Pure rules, tested in tests/recording.test.ts.
import { cairoStart } from "./format";

export type RecordKind = "b2b" | "b2c";
export const isRecordKind = (v: unknown): v is RecordKind => v === "b2b" || v === "b2c";

export const OPENS_BEFORE_MIN = 10;
// A session that runs late, or a laptop that slept near the end, can still be recorded for an hour after the end time.
const CLOSES_AFTER_MIN = 60;
// Trainers often teach without pressing Confirm, so an assigned session is enough.
export const recordable = (status: string) => status === "confirmed" || status === "awaiting_trainer";

type Slot = { date: string; start_time: string; end_time: string };
export function recordingWindow(s: Slot) {
  return { opens: cairoStart(s.date, s.start_time).getTime() - OPENS_BEFORE_MIN * 60_000, ends: cairoStart(s.date, s.end_time).getTime(), closes: cairoStart(s.date, s.end_time).getTime() + CLOSES_AFTER_MIN * 60_000 };
}
// A recording cut short by sleep or a lost microphone starts again by itself only until the session's end time, so a
// laptop opened at home later doesn't record. After that the trainer presses Resume.
export const resumesItself = (ends: number, now: number) => now < ends;

// The session's assigned trainer, or an admin (e.g. the one hosting the online session).
export const mayRecord = (me: { trainer_id: string | null; admin: boolean }, trainerId: string | null) => me.admin || (!!me.trainer_id && me.trainer_id === trainerId);

// Confirmed or not, from 10 minutes before the start. A part recorded in time may arrive later (no internet, laptop
// closed), so sending has no end.
export function recordingProblem(me: { trainer_id: string | null; admin: boolean }, s: Slot & { trainer_id: string | null; status: string }, now = Date.now()): string | null {
  if (!mayRecord(me, s.trainer_id)) return "Only the trainer assigned to this session or an admin can record it.";
  if (!recordable(s.status)) return "This session can't be recorded.";
  if (now < recordingWindow(s).opens) return `Recording opens ${OPENS_BEFORE_MIN} minutes before the session.`;
  return null;
}

export const recordingExt = (mime: string) => (/mp4/.test(mime) ? "m4a" : "webm");
export const recordingFolder = (kind: RecordKind, id: string) => (kind === "b2c" ? `b2c/${id}/` : `${id}/`);
export const recordingPath = (kind: RecordKind, id: string, ext: string, ms: number) => `${recordingFolder(kind, id)}audio-${ms}-recording.${ext}`;
// A path the browser says it uploaded must be one this session's upload link could have made.
export const validRecordingPath = (kind: RecordKind, id: string, path: unknown): path is string =>
  typeof path === "string" && path.startsWith(recordingFolder(kind, id)) && /^audio-\d+-recording\.(webm|m4a)$/.test(path.slice(recordingFolder(kind, id).length));

const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" }).replace(/\u202f/g, " ");
export const recordingName = (from: number, to: number, ext: string) => `Recording ${clock(from)} - ${clock(to)}.${ext}`.replace(/:/g, ".");

// The recorder hands over sound every few seconds. A long silence between two pieces means the laptop slept.
export const SLEEP_GAP_MS = 60_000;
export const wasAsleep = (lastPieceAt: number, now: number) => now - lastPieceAt > SLEEP_GAP_MS;
