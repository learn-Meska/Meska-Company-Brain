// Changing only where a training day or B2C session happens: its location and its Zoom (meeting) link.
// "Edit location & Zoom link" (te.location) is for the Operations Coordinator; "Edit trainings" (te.edit) covers it too.
// Pure rules, tested in tests/location-edit.test.ts.
import { hasAccess } from "./team-access";

type Actor = Parameters<typeof hasAccess>[0];
export const editsLocation = (u: Actor) => hasAccess(u, "te.location") || hasAccess(u, "te.edit");

export type Where = { location: string | null; meeting_link: string | null };

// A meeting link must be a plain https address (Zoom, Teams, Meet…); nothing that a browser would run.
export function cleanMeetingLink(v: unknown): { link: string | null } | { error: string } {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return { link: null };
  if (s.length > 500) return { error: "The Zoom link is too long." };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { error: "The Zoom link must be a full address starting with https://" };
  }
  if (u.protocol !== "https:" || !u.hostname.includes(".")) return { error: "The Zoom link must be a full address starting with https://" };
  return { link: u.toString() };
}

export function readWhere(location: unknown, link: unknown): Where | { error: string } {
  const loc = typeof location === "string" ? location.trim().replace(/\s+/g, " ") : "";
  if (loc.length > 300) return { error: "The location is too long (300 characters at most)." };
  const l = cleanMeetingLink(link);
  if ("error" in l) return l;
  return { location: loc || null, meeting_link: l.link };
}

export const sameWhere = (a: Where, b: Where) => (a.location ?? null) === (b.location ?? null) && (a.meeting_link ?? null) === (b.meeting_link ?? null);

// Only days that are still to happen (or happening today) and not delivered or cancelled.
export const whereEditable = (d: { status: string; date: string; finished_at?: string | null; delivered?: boolean | null }, today: string) =>
  ["needs_trainer", "awaiting_trainer", "confirmed"].includes(d.status) && d.date >= today && !d.finished_at && !d.delivered;
