import "server-only";
import { randomBytes } from "crypto";
import { db } from "./supabase";
import { emailLayout, esc, sendEmail, siteUrl } from "./email";
import { ACCESS, CATEGORY_LABEL as CATEGORY_TEXT, INVITE_DAYS, LEVEL_LABEL, OPERATIONS_ACCESS, type Category, type Level } from "./team-access";

// A category with no levels or ticks of its own: company admin, and the Operations Coordinator (fixed accesses).
const fixed = (c: Category): c is "admin" | "operations" => c === "admin" || c === "operations";

// Adding a category to someone who already signs in: nothing changes until they confirm from the email.
// A new invite for the same person and category replaces the one still waiting.
// `level` is their layer in the portal; a member is assigned to `leaderId` when they confirm.
export async function sendAccessInvite(opts: { user: { id: string; email: string; full_name: string }; category: Category; level: Level; leaderId?: string | null; picked: string[]; by: { id: string; full_name: string } }) {
  const { user, category, level, by } = opts;
  const portalAdmin = level === "admin";
  const permissions = fixed(category) ? [] : ACCESS[category].map((a) => a.key).filter((k) => portalAdmin || opts.picked.includes(k));
  await db().from("access_invites").delete().eq("user_id", user.id).eq("category", category).is("accepted_at", null);
  const token = randomBytes(24).toString("base64url");
  const { error } = await db().from("access_invites").insert({ user_id: user.id, category, portal_admin: portalAdmin, team_leader: !fixed(category) && level === "leader", leader_id: !fixed(category) && level === "member" ? (opts.leaderId ?? null) : null, permissions, token, created_by: by.id });
  if (error) throw new Error(error.message);
  const what = fixed(category) ? CATEGORY_TEXT[category] : level === "member" ? CATEGORY_TEXT[category] : `${CATEGORY_TEXT[category]} (${LEVEL_LABEL[level].toLowerCase()})`;
  const list =
    category === "operations"
      ? ACCESS.approver.filter((a) => (OPERATIONS_ACCESS as readonly string[]).includes(a.key)).map((a) => [a.label, a.hint] as [string, string])
      : fixed(category) || portalAdmin
        ? []
        : ACCESS[category].filter((a) => permissions.includes(a.key)).map((a) => [a.label, a.hint] as [string, string]);
  return sendEmail(
    user.email,
    `Confirm your ${CATEGORY_TEXT[category]} access in Meska Company Brain`,
    emailLayout({
      greeting: `Dear ${esc(user.full_name.split(" ")[0])},`,
      intro: `<b>${esc(by.full_name)}</b> gave you <b>${what}</b> access in Meska Company Brain. Confirm it to start using it. Sign in with your usual email and password if asked. The link works for ${INVITE_DAYS} days.`,
      rows: list.length ? list : undefined,
      button: { label: "Confirm my access", url: `${siteUrl()}/accept-access?token=${token}` },
      footnote: "Didn't expect this? Ignore this email and nothing changes.",
    }),
  );
}
