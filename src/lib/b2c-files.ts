import { checkAudioFile, checkFile, safeName } from "./files";
import { hasAccess } from "./team-access";

// Files on a B2C session's ticket (pure rules, no database): content the booking team shares with the
// trainer, and the session audio. Stored in the "materials" bucket under b2c/<session id>/.

export type B2CFileKind = "content" | "audio";
export const isB2CFileKind = (v: unknown): v is B2CFileKind => v === "content" || v === "audio";

type Viewer = Parameters<typeof hasAccess>[0] & { trainer_id: string | null };
type Session = { trainer_id: string | null; status: string; date: string };

export const b2cFilePath = (sessionId: string, kind: B2CFileKind, fileName: string, ms: number) =>
  `b2c/${sessionId}/${kind === "audio" ? "audio-" : ""}${ms}-${safeName(fileName)}`;

// A path the browser says it uploaded must be one this session's upload URL could have made.
export function validB2CPath(sessionId: string, kind: B2CFileKind, path: unknown) {
  if (typeof path !== "string" || path.includes("..")) return false;
  const rest = path.startsWith(`b2c/${sessionId}/`) ? path.slice(`b2c/${sessionId}/`.length) : null;
  if (!rest || rest.includes("/")) return false;
  return kind === "audio" ? /^audio-\d+-/.test(rest) && !checkAudioFile(rest) : /^\d+-/.test(rest) && !checkFile(rest);
}

// Content: the booking team (assign access). Audio: the team with the audio access, or the session's own trainer
// once the session has come (confirmed, today or earlier).
export function b2cUploadProblem(u: Viewer, s: Session, kind: B2CFileKind, today: string): string | null {
  if (s.status === "cancelled") return "This session was cancelled.";
  if (kind === "content") return hasAccess(u, "te.assign") ? null : "Only the booking team shares content.";
  if (hasAccess(u, "te.audio") || hasAccess(u, "te.assign")) return null;
  if (!u.trainer_id || u.trainer_id !== s.trainer_id) return "Only the session's trainer or the booking team adds the audio.";
  if (s.status !== "confirmed") return "Confirm the session first.";
  if (s.date > today) return "The audio can be added once the session day has come.";
  return null;
}

// Downloading: the booking team, or the session's own trainer.
export const seesB2CFiles = (u: Viewer, s: { trainer_id: string | null }) => hasAccess(u, "te.dashboard") || (!!u.trainer_id && u.trainer_id === s.trainer_id);
// Deleting: the booking team only.
export const deletesB2CFiles = (u: Viewer) => hasAccess(u, "te.assign");
