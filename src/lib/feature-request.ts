// Feature requests: anyone with a login asks for a feature or reports a problem, and follows the answer. The
// managers answer it, set its status and say when to expect it. Pure rules, tested in tests/feature-request.test.ts.
import { DATE } from "./deal";

export const KINDS = { idea: "New feature", problem: "Problem" } as const;
export type Kind = keyof typeof KINDS;

// Which part of the system it is about.
export const AREAS = {
  trainer: "Trainer",
  growth: "Growth",
  approver: "Training Excellence",
  operations: "Operations",
  content: "Content",
  admin: "Admin",
  other: "Something else",
} as const;
export type Area = keyof typeof AREAS;

export const STATUSES = { new: "New", planned: "Planned", in_progress: "In progress", done: "Done", declined: "Declined", merged: "Merged" } as const;
export type Status = keyof typeof STATUSES;
// What a manager can pick; a request becomes "merged" only through Merge.
export const PICKABLE: Status[] = ["new", "planned", "in_progress", "done", "declined"];
export const OPEN: Status[] = ["new", "planned", "in_progress"];
export const isOpen = (s: Status) => OPEN.includes(s);

const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === "string" && Object.hasOwn(o, k);

export const MAX_TITLE = 120;
export const MAX_TEXT = 4000;
export const MAX_IMAGES = 3;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // the size limit of the feature-requests bucket

const text = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");

export const imageExt = (fileName: unknown) => {
  const m = typeof fileName === "string" ? fileName.trim().match(/\.(png|jpe?g|webp)$/i) : null;
  return m ? m[1].toLowerCase().replace("jpeg", "jpg") : null;
};
// Uploads live in the sender's own folder, so nobody can attach someone else's file.
export const isOwnImage = (path: unknown, userId: string) => typeof path === "string" && path.startsWith(`${userId}/`) && /^[0-9a-f-]{36}\.(png|jpg|webp)$/.test(path.slice(userId.length + 1));

export function readRequest(input: { kind?: unknown; area?: unknown; title?: unknown; description?: unknown; images?: unknown[] }, userId: string) {
  if (!has(KINDS, input.kind)) return { error: "Choose whether it's a new feature or a problem." };
  if (!has(AREAS, input.area)) return { error: "Choose what it's related to." };
  const title = text(input.title).replace(/\s+/g, " ");
  if (title.length < 4) return { error: "Write a short title." };
  if (title.length > MAX_TITLE) return { error: `Keep the title under ${MAX_TITLE} characters.` };
  const description = text(input.description);
  if (description.length < 10) return { error: "Describe it in a sentence or more, so it's clear what you need." };
  if (description.length > MAX_TEXT) return { error: `Keep the description under ${MAX_TEXT.toLocaleString("en-US")} characters.` };
  const images = [...new Set(input.images ?? [])];
  if (images.length > MAX_IMAGES) return { error: `Add up to ${MAX_IMAGES} images.` };
  if (!images.every((p) => isOwnImage(p, userId))) return { error: "An image didn't upload. Please add it again." };
  return { kind: input.kind, area: input.area, title, description, images: images as string[] };
}

export function readMessage(v: unknown) {
  const message = text(v);
  if (!message) return { error: "Write a reply first." };
  if (message.length > MAX_TEXT) return { error: `Keep the reply under ${MAX_TEXT.toLocaleString("en-US")} characters.` };
  return { message };
}

// A manager's answer: a status, when to expect it, a reply, or any mix of them. Declining says why. Only open
// requests have an expected date.
export function readAnswer(input: { status?: unknown; expected_on?: unknown; message?: unknown }, now: { status: Status; expected_on: string | null }, today: string) {
  if (!has(STATUSES, input.status) || !PICKABLE.includes(input.status)) return { error: "Choose a status." };
  const status = input.status;
  const message = text(input.message) || null;
  if (message && message.length > MAX_TEXT) return { error: `Keep the reply under ${MAX_TEXT.toLocaleString("en-US")} characters.` };
  const typed = text(input.expected_on);
  if (typed && (!DATE.test(typed) || Number.isNaN(Date.parse(typed)))) return { error: "Check the expected date." };
  const expected_on = isOpen(status) && typed ? typed : null;
  if (expected_on && expected_on !== now.expected_on && expected_on < today) return { error: "The expected date has already passed." };
  if (status === "declined" && now.status !== "declined" && !message) return { error: "Write a short reason, so they know why." };
  if (status === now.status && expected_on === now.expected_on && !message) return { error: "Nothing changed yet. Pick a status or a date, or write a reply." };
  return { status, expected_on, message };
}

export const isLate = (r: { status: Status; expected_on: string | null }, today: string) => isOpen(r.status) && !!r.expected_on && r.expected_on < today;

export type Filters = { status: string; role: string; person: string; kind: string; q: string };
type Listed = { status: Status; created_by_role: string; created_by: string | null; kind: Kind; title: string; description: string; created_by_name: string };

// The dashboard's filters. Without a status it shows what is still open.
export function matches(r: Listed, f: Filters) {
  if (f.status === "all" ? false : has(STATUSES, f.status) ? r.status !== f.status : !isOpen(r.status)) return false;
  if (f.role && r.created_by_role !== f.role) return false;
  if (f.person && r.created_by !== f.person) return false;
  if (f.kind && r.kind !== f.kind) return false;
  const q = f.q.trim().toLowerCase();
  return !q || [r.title, r.description, r.created_by_name].some((x) => x.toLowerCase().includes(q));
}
