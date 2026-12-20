"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { requireUser, ROLE_LABEL } from "@/lib/auth";
import { esc } from "@/lib/email";
import { AREAS, imageExt, isOpen, readAnswer, readMessage, readRequest, STATUSES, type Status } from "@/lib/feature-request";
import { FEATURE_BUCKET, featureRequest, managerRecipients, managesFeatureRequests, requireFeatureRequestManager, senderOf, type FeatureRequest } from "@/lib/feature-requests";
import { fmtDate, todayISO } from "@/lib/format";
import { audit, notify } from "@/lib/notify";
import { db } from "@/lib/supabase";

const PAGE = "/feature-requests";
const refresh = () => revalidatePath(PAGE, "layout");
const multiline = (s: string) => esc(s).replace(/\n/g, "<br>");
const FAILED = { error: "Couldn't save. Please try again." };
const CHANGED = { error: "This request changed in the meantime. Reload the page and try again." };
const longDate = (d: string) => fmtDate(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

// Images go straight from the browser to storage with a one-time link, into the sender's own folder.
export async function createFeatureImageUpload(fileName: string) {
  const me = await requireUser();
  const ext = imageExt(fileName);
  if (!ext) return { error: "Add a PNG, JPG or WebP image." };
  const path = `${me.id}/${randomUUID()}.${ext}`;
  const { data, error } = await db().storage.from(FEATURE_BUCKET).createSignedUploadUrl(path);
  if (error) return { error: "Couldn't start the upload. Please try again." };
  return { path, token: data.token };
}

export async function sendFeatureRequest(fd: FormData) {
  const me = await requireUser();
  const r = readRequest({ kind: fd.get("kind"), area: fd.get("area"), title: fd.get("title"), description: fd.get("description"), images: fd.getAll("image") }, me.id);
  if ("error" in r) return { error: r.error };
  // an admin previewing another view is still an admin
  const role = me.real_role === "admin" ? "admin" : me.role;
  const { data, error } = await db()
    .from("feature_requests")
    .insert({ ...r, created_by: me.id, created_by_name: me.full_name, created_by_role: role })
    .select("id")
    .single();
  if (error || !data) return FAILED;
  const id = (data as { id: string }).id;
  await audit(me.id, "feature_requested", null, { program: r.title, request: id });
  const problem = r.kind === "problem";
  // Every request rings the managers' bell; only a problem is emailed at once.
  await notify((await managerRecipients()).filter((m) => m?.id !== me.id), {
    title: `${problem ? "Problem reported" : "Feature requested"}: ${r.title}`,
    body: `${me.full_name} (${ROLE_LABEL[role]}) · ${AREAS[r.area]}`,
    link: `${PAGE}/${id}`,
    email: problem
      ? {
          subject: `Problem reported on the system: ${r.title}`,
          heading: "Someone reported a problem",
          intro: `<b>${esc(me.full_name)}</b> reported a problem on the Meska Company Brain.`,
          rows: [
            ["Title", esc(r.title)],
            ["From", `${esc(me.full_name)} (${esc(ROLE_LABEL[role])})`],
            ["Related to", esc(AREAS[r.area])],
            ["Description", multiline(r.description)],
            ...(r.images.length ? [["Images", `${r.images.length} attached to the request`] as [string, string]] : []),
          ],
          button: "Open the request",
        }
      : undefined,
  });
  refresh();
  return { ok: "Sent. You'll get a notification when it's answered." };
}

// The sender adds something to their own request; the managers are told.
export async function replyToFeatureRequest(fd: FormData) {
  const me = await requireUser();
  const r = await featureRequest(fd.get("id"));
  if (!r || r.created_by !== me.id) return { error: "Request not found." };
  const m = readMessage(fd.get("message"));
  if ("error" in m) return { error: m.error };
  const { error } = await db().from("feature_request_updates").insert({ request_id: r.id, author_id: me.id, author_name: me.full_name, by_manager: await managesFeatureRequests(me), message: m.message });
  if (error) return FAILED;
  await db().from("feature_requests").update({ updated_at: new Date().toISOString() }).eq("id", r.id);
  await notify((await managerRecipients()).filter((x) => x?.id !== me.id), { title: `Reply on a request: ${r.title}`, body: `${me.full_name}: ${m.message.slice(0, 200)}`, link: `${PAGE}/${r.id}` });
  refresh();
  return { ok: "Reply sent." };
}

// A manager's answer: status, expected date and reply, in one go.
export async function answerFeatureRequest(fd: FormData) {
  const me = await requireFeatureRequestManager();
  const r = await featureRequest(fd.get("id"));
  if (!r) return { error: "Request not found." };
  if (r.status !== fd.get("was")) return CHANGED;
  const a = readAnswer({ status: fd.get("status"), expected_on: fd.get("expected_on"), message: fd.get("message") }, r, todayISO());
  if ("error" in a) return { error: a.error };
  if (!(await change(r, { status: a.status, expected_on: a.expected_on, merged_into: null }, me, a.message))) return CHANGED;
  await audit(me.id, "feature_request_answered", null, { program: r.title, request: r.id, changes: changesOf(r, a) });

  // whoever asked, and whoever asked for the same thing
  await tell(r, a, me.id);
  if (a.status !== r.status || a.expected_on !== r.expected_on) {
    const { data: same } = await db().from("feature_requests").select("id, title, created_by").eq("merged_into", r.id);
    // not the reply itself: it was written to someone else
    for (const s of (same ?? []) as Pick<FeatureRequest, "id" | "title" | "created_by">[]) await tell({ ...s, status: r.status, expected_on: r.expected_on }, { ...a, message: null }, me.id);
  }
  refresh();
  return { ok: "Saved, and the sender was told." };
}

// The same request from two people: this one follows the other, with whatever was merged into it.
export async function mergeFeatureRequest(fd: FormData) {
  const me = await requireFeatureRequestManager();
  const [r, main] = await Promise.all([featureRequest(fd.get("id")), featureRequest(fd.get("into"))]);
  if (!r) return { error: "Request not found." };
  if (!main || main.id === r.id || main.status === "merged") return { error: "Choose the request to merge it into." };
  if (r.status === "merged") return { error: "This request is already merged." };
  if (!(await change(r, { status: "merged", expected_on: null, merged_into: main.id }, me, null))) return CHANGED;
  await db().from("feature_requests").update({ merged_into: main.id }).eq("merged_into", r.id);
  await audit(me.id, "feature_request_merged", null, { program: r.title, request: r.id, into: main.id, comment: `Merged into “${main.title}”` });
  await tell(r, { status: main.status, expected_on: main.expected_on, message: null }, me.id, true);
  refresh();
  return { ok: `Merged into “${main.title}”.` };
}

type Next = { status: Status; expected_on: string | null };

// Saves the new state only if nobody changed it since it was read, then adds it to the history.
async function change(r: FeatureRequest, next: Next & { merged_into: string | null }, me: { id: string; full_name: string }, message: string | null) {
  const { data } = await db()
    .from("feature_requests")
    .update({ ...next, updated_at: new Date().toISOString() })
    .eq("id", r.id)
    .eq("status", r.status)
    .select("id");
  if (!data?.length) return false;
  const moved = next.status !== r.status;
  const dated = next.expected_on !== r.expected_on;
  const { error } = await db()
    .from("feature_request_updates")
    .insert({
      request_id: r.id,
      author_id: me.id,
      author_name: me.full_name,
      by_manager: true,
      message,
      status_from: moved ? r.status : null,
      status_to: moved ? next.status : null,
      expected_from: dated ? r.expected_on : null,
      expected_to: dated ? next.expected_on : null,
    });
  if (error) console.error("[feature requests] history", error.message);
  return true;
}

const changesOf = (r: Next, a: Next) => [
  ...(a.status !== r.status ? [{ field: "Status", from: STATUSES[r.status], to: STATUSES[a.status] }] : []),
  ...(a.expected_on !== r.expected_on ? [{ field: "Expected", from: r.expected_on ?? "—", to: a.expected_on ?? "—" }] : []),
];

async function tell(r: { id: string; title: string; created_by: string | null } & Next, a: Next & { message: string | null }, by: string, merged = false) {
  const to = await senderOf(r);
  if (!to || to.id === by) return;
  const moved = a.status !== r.status;
  const what = merged
    ? "Someone already asked for this, so your request now follows theirs."
    : moved
      ? `It is now <b>${esc(STATUSES[a.status])}</b>.`
      : a.expected_on !== r.expected_on
        ? a.expected_on
          ? `The expected date is now <b>${esc(longDate(a.expected_on))}</b>.`
          : "It no longer has an expected date."
        : "There is a reply.";
  const title = merged ? `Your request joined a similar one: ${r.title}` : moved ? `Your request is ${STATUSES[a.status].toLowerCase()}: ${r.title}` : `Update on your request: ${r.title}`;
  await notify([to], {
    title,
    body: a.message?.slice(0, 300) ?? (isOpen(a.status) && a.expected_on ? `Expected ${longDate(a.expected_on)}` : undefined),
    link: `${PAGE}/${r.id}`,
    email: {
      subject: title,
      heading: "An update on your request",
      intro: `There is news on your request <b>${esc(r.title)}</b>. ${what}`,
      rows: [
        ["Status", esc(STATUSES[a.status])],
        ...(a.expected_on ? [["Expected", esc(longDate(a.expected_on))] as [string, string]] : []),
        ...(a.message ? [["Reply", multiline(a.message)] as [string, string]] : []),
      ],
      button: "Open your request",
    },
  });
}
