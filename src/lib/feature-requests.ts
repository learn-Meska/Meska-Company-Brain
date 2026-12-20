import "server-only";
import { notFound } from "next/navigation";
import { requireUser } from "./auth";
import { clientEmailManagers } from "./client-emails";
import type { Area, Kind, Status } from "./feature-request";
import { isUuid } from "./format";
import { staffById, userById } from "./notify";
import { getSetting } from "./scoring";
import { db, fetchAll } from "./supabase";

export const FEATURE_BUCKET = "feature-requests";

// The logins that see every request, answer them and get the alerts (settings.feature_requests.managers; until
// that is set, the client email managers).
export async function featureRequestManagers(): Promise<string[]> {
  const own = await getSetting<{ managers?: string[] }>("feature_requests", {});
  return own.managers?.length ? own.managers : clientEmailManagers();
}
export const managesFeatureRequests = async (u: { id: string } | null) => !!u && (await featureRequestManagers()).includes(u.id);
export const managerRecipients = async () => Promise.all((await featureRequestManagers()).map((id) => staffById(id)));

export async function requireFeatureRequestManager() {
  const u = await requireUser();
  if (!(await managesFeatureRequests(u))) notFound();
  return u;
}

export type FeatureRequest = {
  id: string;
  kind: Kind;
  area: Area;
  title: string;
  description: string;
  images: string[];
  status: Status;
  expected_on: string | null;
  merged_into: string | null;
  created_by: string | null;
  created_by_name: string;
  created_by_role: string;
  created_at: string;
  updated_at: string;
};
export type FeatureUpdate = {
  id: string;
  request_id: string;
  author_name: string;
  by_manager: boolean;
  message: string | null;
  status_from: Status | null;
  status_to: Status | null;
  expected_from: string | null;
  expected_to: string | null;
  created_at: string;
};
const REQUEST = "id, kind, area, title, description, images, status, expected_on, merged_into, created_by, created_by_name, created_by_role, created_at, updated_at";
const UPDATE = "id, request_id, author_name, by_manager, message, status_from, status_to, expected_from, expected_to, created_at";

const newestFirst = (a: FeatureRequest, b: FeatureRequest) => b.created_at.localeCompare(a.created_at);

export async function allFeatureRequests(): Promise<FeatureRequest[]> {
  const { data, error } = await fetchAll<FeatureRequest>((a, b) => db().from("feature_requests").select(REQUEST).order("id").range(a, b));
  if (error) throw new Error("feature_requests could not be read");
  return data.sort(newestFirst);
}

// The sender's own requests. A merged one shows the status and date of the request it was merged into.
export async function myFeatureRequests(userId: string): Promise<FeatureRequest[]> {
  const { data, error } = await db().from("feature_requests").select(REQUEST).eq("created_by", userId);
  if (error) throw new Error("feature_requests could not be read");
  const mine = ((data ?? []) as FeatureRequest[]).sort(newestFirst);
  return Promise.all(mine.map(followed));
}

export async function followed(r: FeatureRequest): Promise<FeatureRequest> {
  if (r.status !== "merged" || !r.merged_into) return r;
  const main = await featureRequest(r.merged_into);
  return main ? { ...r, status: main.status, expected_on: main.expected_on } : r;
}

export async function featureRequest(id: unknown): Promise<FeatureRequest | null> {
  if (typeof id !== "string" || !isUuid(id)) return null;
  const { data } = await db().from("feature_requests").select(REQUEST).eq("id", id).maybeSingle();
  return (data as FeatureRequest | null) ?? null;
}

export async function featureUpdates(id: string): Promise<FeatureUpdate[]> {
  const { data } = await db().from("feature_request_updates").select(UPDATE).eq("request_id", id);
  return ((data ?? []) as FeatureUpdate[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

// Short-lived links to the private images.
export async function imageLinks(paths: string[]): Promise<string[]> {
  const links = await Promise.all(paths.map((p) => db().storage.from(FEATURE_BUCKET).createSignedUrl(p, 3600)));
  return links.flatMap((l) => (l.data?.signedUrl ? [l.data.signedUrl] : []));
}

// The sender, unless their access was removed since: a team member without roles who isn't a trainer either.
export async function senderOf(r: { created_by: string | null }) {
  const staff = await staffById(r.created_by);
  if (staff || !r.created_by) return staff;
  const { data } = await db().from("trainers").select("id").eq("user_id", r.created_by).maybeSingle();
  return data ? userById(r.created_by) : null;
}
