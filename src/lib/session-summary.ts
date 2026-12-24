// The summary the 5 PM transcripts job writes for a session, next to its transcript: what was covered, what
// participants asked, and what to improve (from the transcript and the feedback together). Pure.
export type SessionSummary = { covered: string[]; questions: string[]; improve: string[] };

const LINES = 12;
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.replace(/\s+/g, " ").trim().slice(0, 600)).slice(0, LINES) : []);
export function readSummary(v: unknown): SessionSummary | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const s = { covered: list(o.covered), questions: list(o.questions), improve: list(o.improve) };
  return s.covered.length ? s : null;
}
