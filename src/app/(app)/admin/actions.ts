"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { mainRole, requireRole, requireSettingsEditor, requireTrainerManager } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { emailLayout, sendEmail, siteUrl } from "@/lib/email";
import { isUuid } from "@/lib/format";
import { isPhase, phaseLabel } from "@/lib/phase";
import { hasUnprintable } from "@/lib/pdf-text";
import { ensureAuthUser, rolesText, sendInvite, STAFF_ROLES } from "@/lib/team-invite";
import { sendAccessInvite } from "@/lib/access-invite";
import { applyCategory, cleanPermissions, dropCategory, isCategory, isLevel, leaderError, leaderOptions, TEAM_LABEL, type Category, type Level } from "@/lib/team-access";
import { teamPeople } from "@/lib/team-people";
import { audit } from "@/lib/notify";
import { supportFilter } from "@/lib/support";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
// An empty field is "not a number", never 0.
const num = (fd: FormData, k: string) => (str(fd, k) === "" ? NaN : Number(str(fd, k)));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Keeps raw database messages in the server log; people get something they can act on.
function failed(where: string, error: { message: string; code?: string }) {
  console.error(`[${where}]`, error.message);
  if (error.code === "23503") return { error: "It's still in use elsewhere, so it can't be changed or removed." };
  if (error.code === "23505") return { error: "That already exists." };
  return { error: "Couldn't save. Please try again." };
}

function done(path: string, ok = "Saved.") {
  revalidatePath(path);
  return { ok };
}

/* ---------- Skills & lists ---------- */

export async function addSkill(fd: FormData) {
  await requireSettingsEditor();
  const name = str(fd, "name").replace(/\s+/g, " ");
  if (!name) return { error: "Enter a skill name." };
  if (name.length > 100) return { error: "Keep the name under 100 characters." };
  const { error } = await db().from("skills").insert({ name });
  if (error) return error.code === "23505" ? { error: "That skill already exists." } : failed("addSkill", error);
  return done("/admin/settings", `Added “${name}”.`);
}

export async function deleteSkill(fd: FormData) {
  await requireSettingsEditor();
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Skill not found." };
  // An open training that needs the skill would then match no trainer at all.
  const { count } = await db().from("bookings").select("id", { count: "exact", head: true }).contains("skill_ids", [id]).in("status", ["needs_trainer", "pending_approval", "awaiting_trainer", "confirmed"]);
  if (count) return { error: `${count} active training${count > 1 ? "s need" : " needs"} this skill, so it can't be removed yet.` };
  // Trainers who have it lose the tag.
  await db().from("trainer_skills").delete().eq("skill_id", id);
  const { error } = await db().from("skills").delete().eq("id", id);
  if (error) return failed("deleteSkill", error);
  revalidatePath("/admin/settings");
}

export async function addLookup(fd: FormData) {
  await requireSettingsEditor();
  const name = str(fd, "name").replace(/\s+/g, " ");
  const kind = str(fd, "kind");
  if (!["audience", "function", "industry"].includes(kind)) return { error: "Pick which list to add to." };
  if (!name) return { error: "Enter a name." };
  if (name.length > 100) return { error: "Keep the name under 100 characters." };
  const { data: last } = await db().from("lookups").select("sort").eq("kind", kind).order("sort", { ascending: false }).limit(1).maybeSingle();
  const { error } = await db().from("lookups").insert({ kind, name, sort: ((last as { sort: number } | null)?.sort ?? 0) + 1 });
  if (error) return error.code === "23505" ? { error: "That one already exists." } : failed("addLookup", error);
  return done("/admin/settings", `Added “${name}”.`);
}

export async function deleteLookup(fd: FormData) {
  await requireSettingsEditor();
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Not found." };
  const { count } = await db().from("bookings").select("id", { count: "exact", head: true }).or(`audience_id.eq.${id},function_id.eq.${id},industry_id.eq.${id}`);
  if (count) return { error: `It's used by ${count} booking${count > 1 ? "s" : ""}, so it can't be removed.` };
  // Trainer tags and tier audiences that point at it go with it.
  await db().from("trainer_lookups").delete().eq("lookup_id", id);
  await db().from("tier_audience").delete().eq("lookup_id", id);
  const { error } = await db().from("lookups").delete().eq("id", id);
  if (error) return failed("deleteLookup", error);
  revalidatePath("/admin/settings");
}

/* ---------- Score categories, tiers, rules (admins and booking managers) ---------- */

export async function saveCategory(fd: FormData) {
  await requireSettingsEditor();
  const id = str(fd, "id");
  const row = { name: str(fd, "name"), weight: num(fd, "weight"), source: str(fd, "source") || "manual" };
  if (!row.name) return { error: "Enter a category name." };
  if (!(row.weight >= 0 && row.weight <= 1000)) return { error: "Weight must be a number from 0 to 1000." };
  if (row.source !== "manual" && row.source !== "feedback") return { error: "Pick where the score comes from." };
  if (id && !isUuid(id)) return { error: "Category not found." };
  const { error } = id ? await db().from("score_categories").update(row).eq("id", id) : await db().from("score_categories").insert({ ...row, sort: 99 });
  if (error) return failed("saveCategory", error);
  return done("/admin/settings");
}

export async function deleteCategory(fd: FormData) {
  await requireSettingsEditor();
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Category not found." };
  await db().from("trainer_scores").delete().eq("category_id", id);
  const { error } = await db().from("score_categories").delete().eq("id", id);
  if (error) return failed("deleteCategory", error);
  revalidatePath("/admin/settings");
}

export async function saveTier(fd: FormData) {
  await requireSettingsEditor();
  const id = str(fd, "id");
  const row = { name: str(fd, "name"), min_score: num(fd, "min_score"), color: str(fd, "color") || "#2563EB" };
  if (!row.name) return { error: "Enter a tier name." };
  if (!(row.min_score >= 0 && row.min_score <= 100)) return { error: "Minimum score must be between 0 and 100." };
  if (!/^#[0-9a-f]{6}$/i.test(row.color)) return { error: "Pick a colour." };
  if (id && !isUuid(id)) return { error: "Tier not found." };
  // Only audience levels that still exist, so one stale tick can't wipe the whole list.
  const picked = fd.getAll("audience").map(String).filter(isUuid);
  const { data: live, error: liveError } = picked.length ? await db().from("lookups").select("id").eq("kind", "audience").in("id", picked) : { data: [], error: null };
  if (liveError) return failed("saveTier audience", liveError);
  const audience = ((live ?? []) as { id: string }[]).map((l) => l.id);
  const res = id ? await db().from("tiers").update(row).eq("id", id).select("id").single() : await db().from("tiers").insert(row).select("id").single();
  if (res.error) return failed("saveTier", res.error);
  const tierId = (res.data as { id: string }).id;
  if (audience.length) {
    const { error } = await db().from("tier_audience").upsert(audience.map((lookup_id) => ({ tier_id: tierId, lookup_id })));
    if (error) return failed("saveTier audience", error);
  }
  let clear = db().from("tier_audience").delete().eq("tier_id", tierId);
  if (audience.length) clear = clear.not("lookup_id", "in", `(${audience.join(",")})`);
  const { error } = await clear;
  if (error) return failed("saveTier audience", error);
  return done("/admin/settings");
}

export async function deleteTier(fd: FormData) {
  await requireSettingsEditor();
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Tier not found." };
  await db().from("tier_audience").delete().eq("tier_id", id);
  const { error } = await db().from("tiers").delete().eq("id", id);
  if (error) return failed("deleteTier", error);
  revalidatePath("/admin/settings");
}

export async function saveRules(fd: FormData) {
  await requireSettingsEditor();
  const cancellation = { notice_hours: num(fd, "notice_hours"), min_reason_chars: num(fd, "min_reason_chars") };
  const trainer_response = { hours: num(fd, "response_hours") };
  const availability_deadline = { day_of_month: num(fd, "deadline_day") };
  if (![...Object.values(cancellation), trainer_response.hours, availability_deadline.day_of_month].every((v) => Number.isInteger(v) && v >= 0))
    return { error: "All values must be whole numbers of 0 or more." };
  if (cancellation.notice_hours > 720 || cancellation.min_reason_chars > 2000) return { error: "Short notice can be at most 720 hours and the reason at most 2,000 characters." };
  if (trainer_response.hours < 1 || trainer_response.hours > 720) return { error: "The trainer must confirm within 1 to 720 hours." };
  if (availability_deadline.day_of_month < 1 || availability_deadline.day_of_month > 28) return { error: "Availability is due on a day from 1 to 28." };
  const { error } = await db().from("settings").upsert([
    { key: "cancellation", value: cancellation },
    { key: "trainer_response", value: trainer_response },
    { key: "availability_deadline", value: availability_deadline },
  ]);
  if (error) return failed("saveRules", error);
  return done("/admin/settings", "Rules saved.");
}

/* ---------- Team & access (admin only) ---------- */

// For a login that already has a password (e.g. an admin who is also a trainer): no set-password
// link, which would only ask them to replace the password they already use.
async function sendTrainerAccess(email: string, name: string) {
  return sendEmail(
    email,
    "Your trainer profile is ready in Meska Company Brain",
    emailLayout({
      greeting: `Dear ${name.split(" ")[0]},`,
      intro: "Your trainer profile is now linked to your existing Meska Company Brain login. Sign in with your usual email and password, then choose <b>Trainer</b> under “View as” to see your trainings and availability.",
      button: { label: "Sign in", url: `${siteUrl()}/login` },
      footnote: "Never set a password, or forgot it? Use “Forgot your password?” on the sign-in page.",
    }),
  );
}

const pickAccess = (fd: FormData) => fd.getAll("access").map(String);
// The layer in the portal (admin, team leader or member) and, for a member, the leader they're assigned to.
const levelOf = (fd: FormData): Level => {
  const v = fd.get("level");
  return isLevel(v) ? v : "member";
};
const leaderIdOf = (fd: FormData, level: Level) => (level === "member" ? str(fd, "leader_id") || null : null);
// A member must be assigned to one of the portal's team leaders or admins (never themselves).
async function leaderProblem(category: Category, level: Level, leaderId: string | null, memberId?: string) {
  if (category === "admin") return null;
  return leaderError(level, leaderId, leaderOptions(await teamPeople(), category, memberId));
}
const isStaffRoles = (roles: string[]) => roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));
const CATEGORY_TEXT: Record<Category, string> = { ...TEAM_LABEL, admin: "Admin" };
type AccessRow = { roles: string[] | null; team_admin_of: string[] | null; team_leader_of: string[] | null; reports_to: Record<string, string> | null; permissions: string[] | null };
const ACCESS_COLS = "roles, team_admin_of, team_leader_of, reports_to, permissions";
const accessOf = (r: AccessRow | null) => ({ roles: r?.roles ?? [], team_admin_of: r?.team_admin_of ?? [], team_leader_of: r?.team_leader_of ?? [], reports_to: r?.reports_to ?? {}, permissions: r?.permissions ?? [] });

function accessError(category: Category, picked: string[], level: Level) {
  if (category === "admin" || level === "admin") return null;
  return cleanPermissions([category], picked).length ? null : "Turn on at least one access, or make them portal admin.";
}

async function signsIn(id: string) {
  const { data } = await db().auth.admin.getUserById(id);
  return !!data?.user?.last_sign_in_at;
}

// Emails a confirmation link for a new category; the access is added only once they confirm.
async function askToConfirm(me: { id: string; full_name: string }, user: { id: string; email: string; full_name: string }, category: Category, picked: string[], level: Level, leaderId: string | null, back = "/admin/users") {
  let sent = true;
  try {
    sent = await sendAccessInvite({ user, category, level, leaderId, picked, by: me });
  } catch (e) {
    console.error("[askToConfirm]", e instanceof Error ? e.message : e);
    return { error: "Couldn't create the confirmation. Please try again." };
  }
  await audit(me.id, "access_invited", null, { id: user.id, category, level, leader: leaderId });
  revalidatePath("/admin/users");
  redirect(`${back}?${new URLSearchParams({ pending: user.full_name, category: CATEGORY_TEXT[category], ...(sent ? {} : { unsent: user.email }) })}`);
}

// Create user: one category and its accesses, then the set-your-password email.
export async function addTeamMember(fd: FormData) {
  const me = await requireRole("admin");
  const email = str(fd, "email").toLowerCase();
  const full_name = str(fd, "full_name");
  const category = str(fd, "category");
  if (!email || !full_name) return { error: "Enter a name and email." };
  if (!EMAIL.test(email)) return { error: "Enter a valid email address." };
  if (full_name.length > 120) return { error: "Keep the name under 120 characters." };
  if (!isCategory(category)) return { error: "Choose a category." };
  const picked = pickAccess(fd);
  const level = levelOf(fd);
  const leaderId = leaderIdOf(fd, level);
  const bad = accessError(category, picked, level);
  if (bad) return { error: bad };
  const { data: existing } = await db().from("app_users").select(`id, full_name, ${ACCESS_COLS}`).eq("email", email).maybeSingle();
  const cur = existing as (AccessRow & { id: string; full_name: string }) | null;
  const noLeader = await leaderProblem(category, level, leaderId, cur?.id);
  if (noLeader) return { error: noLeader };
  // Someone who already has a login (a company admin, another portal's member, a trainer who signs in) must
  // confirm the new category from an email before it's added. Yourself included.
  if (cur && (isStaffRoles(cur.roles ?? []) || (await signsIn(cur.id)))) {
    if ((cur.roles ?? []).includes(category)) return { error: `They already have ${CATEGORY_TEXT[category]}. Open them in the list to change their access.` };
    return askToConfirm(me, { id: cur.id, email, full_name: cur.full_name }, category, picked, level, leaderId);
  }
  let sent = true;
  try {
    const { id } = await ensureAuthUser(email);
    // A previously removed member was blocked from signing in; adding them back lifts that.
    await db().auth.admin.updateUserById(id, { ban_duration: "none" });
    // A trainer being added to the team keeps the trainer pages.
    const next = applyCategory(accessOf(cur), category, picked, level, leaderId);
    const { error } = await db()
      .from("app_users")
      .upsert({ id, email, full_name, role: mainRole(next.roles), ...next });
    if (error) return failed("addTeamMember", error);
    await audit(me.id, "team_member_added", null, { email, category, level, leader: leaderId, access: next.permissions });
    try {
      await sendInvite(email, full_name, CATEGORY_TEXT[category]);
    } catch (e) {
      console.error("[addTeamMember invite]", e instanceof Error ? e.message : e);
      sent = false;
    }
  } catch (e) {
    console.error("[addTeamMember]", e instanceof Error ? e.message : e);
    return { error: "Couldn't create the user. Please try again." };
  }
  revalidatePath("/admin/users");
  redirect(`/admin/users?${new URLSearchParams(sent ? { added: email } : { unsent: email })}`);
}

// Edit user: the accesses of one category (adding the category if they weren't in it).
export async function updateTeamMember(fd: FormData) {
  const me = await requireRole("admin");
  const id = str(fd, "id");
  const category = str(fd, "category");
  if (!isUuid(id)) return { error: "Member not found." };
  if (!isCategory(category)) return { error: "Choose a category." };
  const picked = pickAccess(fd);
  const level = levelOf(fd);
  const leaderId = leaderIdOf(fd, level);
  const bad = accessError(category, picked, level) ?? (await leaderProblem(category, level, leaderId, id));
  if (bad) return { error: bad };
  const { data } = await db().from("app_users").select(`email, full_name, ${ACCESS_COLS}`).eq("id", id).maybeSingle();
  if (!data) return { error: "Member not found." };
  const row = data as AccessRow & { email: string; full_name: string };
  // A category they don't have yet must be confirmed by them first; changing an existing one applies now.
  if (!(row.roles ?? []).includes(category)) return askToConfirm(me, { id, email: row.email, full_name: row.full_name }, category, picked, level, leaderId, `/admin/users/${id}`);
  const next = applyCategory(accessOf(row), category, picked, level, leaderId);
  const { error } = await db().from("app_users").update({ role: mainRole(next.roles), ...next }).eq("id", id);
  if (error) return failed("updateTeamMember", error);
  await audit(me.id, "team_admin_changed", null, { id, category, level, leader: leaderId, access: next.permissions });
  revalidatePath("/admin/users");
  revalidatePath("/team");
  redirect(`/admin/users/${id}?category=${category}&saved=1`);
}

// Takes someone out of one category. Their last category goes through removeTeamMember instead.
export async function removeFromCategory(fd: FormData) {
  const me = await requireRole("admin");
  const id = str(fd, "id");
  const category = str(fd, "category");
  if (!isUuid(id) || !isCategory(category)) return { error: "Member not found." };
  if (id === me.id && category === "admin") return { error: "You can't remove your own admin access." };
  const { data } = await db().from("app_users").select(ACCESS_COLS).eq("id", id).maybeSingle();
  if (!data) return { error: "Member not found." };
  const next = dropCategory(accessOf(data as AccessRow), category);
  if (!isStaffRoles(next.roles)) return { error: "This is their only category. Use “Remove user” instead." };
  const { error } = await db().from("app_users").update({ role: mainRole(next.roles), ...next }).eq("id", id);
  if (error) return failed("removeFromCategory", error);
  await audit(me.id, "team_admin_changed", null, { id, removed_category: category });
  revalidatePath("/admin/users");
  redirect(`/admin/users/${id}?saved=1`);
}

// Access is taken away, not the record: their name stays on past bookings and in the activity log,
// and their sign-in is blocked so an open session or an old invite link stops working.
export async function removeTeamMember(fd: FormData) {
  const me = await requireRole("admin");
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Member not found." };
  if (id === me.id) return { error: "You can't remove yourself." };
  const { data: cur } = await db().from("app_users").select("roles").eq("id", id).maybeSingle();
  if (!cur) return { error: "Member not found." };
  // Someone who is also a trainer keeps the trainer pages; only the team access goes.
  const { data: t } = await db().from("trainers").select("id").eq("user_id", id).maybeSingle();
  const { error } = await db()
    .from("app_users")
    .update({ role: "trainer", roles: [], team_admin_of: [], team_leader_of: [], reports_to: {}, permissions: [], can_manage_trainers: false })
    .eq("id", id);
  if (error) return failed("removeTeamMember", error);
  if (!t) {
    const { error: banError } = await db().auth.admin.updateUserById(id, { ban_duration: "876000h" });
    if (banError) console.error("[removeTeamMember ban]", banError.message);
  }
  await audit(me.id, "team_member_removed", null, { id });
  revalidatePath("/admin/users");
  redirect("/admin/users?removed=1");
}

export async function resendTeamInvite(fd: FormData) {
  await requireRole("admin");
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Member not found." };
  const { data } = await db().from("app_users").select("email, full_name, role, roles").eq("id", id).maybeSingle();
  const u = data as { email: string; full_name: string; role: string; roles: string[] | null } | null;
  if (!u) return { error: "Member not found." };
  try {
    await sendInvite(u.email, u.full_name, rolesText(u.roles?.length ? u.roles : [u.role]));
  } catch (e) {
    console.error("[resendTeamInvite]", e instanceof Error ? e.message : e);
    return { error: "The invitation couldn't be sent. Please try again." };
  }
  return { ok: `Invitation re-sent to ${u.email}.` };
}

/* ---------- Trainer profiles (admin or Mahmoud) ---------- */

function trainerFields(fd: FormData) {
  return {
    full_name: str(fd, "full_name"),
    email: str(fd, "email").toLowerCase() || null,
    phone: str(fd, "phone") || null,
    bio: str(fd, "bio") || null,
    active: fd.get("active") !== "off",
    title: str(fd, "title") || null,
    overview: str(fd, "overview") || null,
    credentials: str(fd, "credentials") || null,
    footprint_intro: str(fd, "footprint_intro") || null,
    footprint: str(fd, "footprint") || null,
    expertise: str(fd, "expertise") || null,
    thought_leadership: str(fd, "thought_leadership") || null,
    feedback_name: str(fd, "feedback_name") || null,
  };
}

// Replaces a trainer's skills and tags. Only ids that still exist are kept, and new rows go in
// before old ones come out, so a stale form can never leave the trainer with nothing.
async function saveTrainerTags(trainerId: string, fd: FormData) {
  const wantSkills = [...new Set(fd.getAll("skills").map(String).filter(isUuid))];
  const wantLookups = [...new Set(fd.getAll("lookups").map(String).filter(isUuid))];
  const [{ data: s, error: se }, { data: l, error: le }] = await Promise.all([
    wantSkills.length ? db().from("skills").select("id").in("id", wantSkills) : Promise.resolve({ data: [], error: null }),
    wantLookups.length ? db().from("lookups").select("id").in("id", wantLookups) : Promise.resolve({ data: [], error: null }),
  ]);
  // If the lists can't be read, change nothing: an empty answer here would delete every tag below.
  if (se || le) return failed("saveTrainerTags", (se ?? le)!);
  const skills = ((s ?? []) as { id: string }[]).map((x) => x.id);
  const lookups = ((l ?? []) as { id: string }[]).map((x) => x.id);
  if (skills.length) {
    const { error } = await db().from("trainer_skills").upsert(skills.map((skill_id) => ({ trainer_id: trainerId, skill_id })));
    if (error) return failed("saveTrainerTags", error);
  }
  if (lookups.length) {
    const { error } = await db().from("trainer_lookups").upsert(lookups.map((lookup_id) => ({ trainer_id: trainerId, lookup_id })));
    if (error) return failed("saveTrainerTags", error);
  }
  let dropSkills = db().from("trainer_skills").delete().eq("trainer_id", trainerId);
  if (skills.length) dropSkills = dropSkills.not("skill_id", "in", `(${skills.join(",")})`);
  let dropLookups = db().from("trainer_lookups").delete().eq("trainer_id", trainerId);
  if (lookups.length) dropLookups = dropLookups.not("lookup_id", "in", `(${lookups.join(",")})`);
  const [a, b] = await Promise.all([dropSkills, dropLookups]);
  if (a.error || b.error) return failed("saveTrainerTags", (a.error ?? b.error)!);
  return null;
}

// The profile PDF can only print Latin text; say so instead of letting it vanish silently.
function pdfNote(row: ReturnType<typeof trainerFields>) {
  const fields = [row.full_name, row.title, row.overview, row.credentials, row.footprint_intro, row.footprint, row.expertise, row.thought_leadership];
  return fields.some(hasUnprintable) ? " Note: some characters (e.g. Arabic) can't be printed in the profile PDF and will be left out there; the profile page shows them." : "";
}

function checkTrainer(row: ReturnType<typeof trainerFields>) {
  if (!row.full_name) return "Enter the trainer's name.";
  if (row.full_name.length > 120) return "Keep the name under 120 characters.";
  if (row.email && !EMAIL.test(row.email)) return "Enter a valid email address.";
  return null;
}

export async function createTrainer(fd: FormData) {
  const me = await requireTrainerManager();
  const row = trainerFields(fd);
  const invalid = checkTrainer(row);
  if (invalid) return { error: invalid };
  const { data, error } = await db().from("trainers").insert(row).select("id").single();
  if (error) return error.code === "23505" ? { error: "A trainer with that email already exists." } : failed("createTrainer", error);
  const id = (data as { id: string }).id;
  const tagError = await saveTrainerTags(id, fd);
  await audit(me.id, "trainer_created", null, { id, name: row.full_name });
  // A new trainer always hears from us: the invitation (set-your-password link, or sign-in note for an
  // existing login) goes out as soon as the profile exists. Never leave a new trainer without an email.
  const invited = row.email ? await inviteTrainerById(me, id) : null;
  const inviteFailed = !invited || "error" in invited;
  const inviteNote = !invited
    ? "No email on the profile, so no invitation was sent. Add their email and save to send it."
    : "error" in invited
      ? `The invitation email failed: ${invited.error} Use “Send invitation” below.`
      : invited.ok;
  // the create form uploads the photo and CV next, then opens the edit page (which shows inviteNote)
  return { ok: (tagError ? "Profile created, but the skills couldn't be saved. Add them on the edit page." : "Profile created.") + pdfNote(row), id, inviteNote, inviteFailed };
}

export async function updateTrainer(fd: FormData) {
  const me = await requireTrainerManager();
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Trainer not found." };
  const row = trainerFields(fd);
  const invalid = checkTrainer(row);
  if (invalid) return { error: invalid };
  const { data: cur } = await db().from("trainers").select("user_id, email").eq("id", id).maybeSingle();
  if (!cur) return { error: "Trainer not found." };
  const { user_id: uid, email: oldEmail } = cur as { user_id: string | null; email: string | null };
  const emailChanged = (oldEmail ?? null) !== row.email;
  // The email is their sign-in once invited, so it moves with the login (admins only) or not at all.
  if (uid && emailChanged) {
    if (me.role !== "admin") return { error: "This trainer already has a login. Only an admin can change their email." };
    if (!row.email) return { error: "A trainer with a login needs an email." };
    const { data: taken } = await db().from("app_users").select("id").eq("email", row.email).neq("id", uid).maybeSingle();
    if (taken) return { error: "Another login already uses that email." };
    const { error: authError } = await db().auth.admin.updateUserById(uid, { email: row.email, email_confirm: true });
    if (authError) return failed("updateTrainer email", authError);
  }
  const { error } = await db().from("trainers").update(row).eq("id", id);
  if (error) return error.code === "23505" ? { error: "Another trainer already uses that email." } : failed("updateTrainer", error);
  const tagError = await saveTrainerTags(id, fd);
  // keep the login profile's name/email in step
  if (uid) await db().from("app_users").update({ full_name: row.full_name, ...(emailChanged && row.email ? { email: row.email } : {}) }).eq("id", uid);
  // A trainer who gets an email (or a new one) before they have a login is invited right away.
  let inviteNote = "";
  if (!uid && emailChanged && row.email) {
    const invited = await inviteTrainerById(me, id);
    inviteNote = "error" in invited ? ` But the invitation email failed: ${invited.error}` : ` ${invited.ok}`;
  }
  revalidatePath(`/trainers/${id}`);
  return tagError ?? { ok: "Profile saved." + inviteNote + pdfNote(row) };
}

export async function saveTrainerScores(fd: FormData) {
  await requireTrainerManager();
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Trainer not found." };
  // Check everything before writing anything.
  const fixed = str(fd, "fixed_total");
  if (fixed && !(Number(fixed) >= 0 && Number(fixed) <= 100)) return { error: "The fixed total must be between 0 and 100." };
  const { data: cats } = await db().from("score_categories").select("id");
  const known = new Set(((cats ?? []) as { id: string }[]).map((c) => c.id));
  const rows: { trainer_id: string; category_id: string; score: number; updated_at: string }[] = [];
  const cleared: string[] = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("score_") || !known.has(k.slice(6))) continue;
    if (String(v).trim() === "") {
      cleared.push(k.slice(6));
      continue;
    }
    const score = Number(v);
    if (!(score >= 0 && score <= 100)) return { error: "Scores must be between 0 and 100." };
    rows.push({ trainer_id: id, category_id: k.slice(6), score, updated_at: new Date().toISOString() });
  }
  if (rows.length) {
    const { error } = await db().from("trainer_scores").upsert(rows);
    if (error) return failed("saveTrainerScores", error);
  }
  if (cleared.length) {
    const { error } = await db().from("trainer_scores").delete().eq("trainer_id", id).in("category_id", cleared);
    if (error) return failed("saveTrainerScores", error);
  }
  const { error } = await db().from("trainers").update({ score_override: fixed ? Number(fixed) : null }).eq("id", id);
  if (error) return failed("saveTrainerScores", error);
  revalidatePath(`/trainers/${id}`);
  return { ok: "Scores saved. Total and tier are updated." };
}

// Admins and Training Excellence: move a trainer along the onboarding line, or mark them as shadowing alongside it.
export async function setTrainerPhase(fd: FormData) {
  const me = await requireTrainerManager();
  const id = str(fd, "id");
  const phase = str(fd, "phase");
  const from = str(fd, "from");
  const along = str(fd, "also_shadowing");
  if (!isUuid(id)) return { error: "Trainer not found." };
  if (!isPhase(phase) || !isPhase(from)) return { error: "Choose the phase again." };
  // In the Shadowing phase itself "alongside" means nothing, so it is cleared.
  const update = { phase, ...(phase === "shadowing" ? { also_shadowing: false } : along ? { also_shadowing: along === "on" } : {}) };
  // Only if nobody moved them in the meantime.
  const { data, error } = await db().from("trainers").update(update).eq("id", id).eq("phase", from).select("full_name");
  if (error) return failed("setTrainerPhase", error);
  const t = (data ?? [])[0] as { full_name: string } | undefined;
  if (!t) return { error: "This trainer's phase changed in the meantime. Refresh the page." };
  await audit(me.id, "trainer_phase_set", null, { trainer: t.full_name, from: phaseLabel(from), to: phaseLabel(phase), ...(along ? { also_shadowing: along === "on" } : {}) });
  for (const p of ["/trainers", `/trainers/${id}`, `/trainers/${id}/edit`]) revalidatePath(p);
  if (phase !== from) return { ok: `${t.full_name} moved to ${phaseLabel(phase)}.` };
  return { ok: along === "on" ? `${t.full_name} can now shadow trainings.` : `${t.full_name} no longer shadows trainings.` };
}

// Admins and Training Excellence: set a trainer's tier by hand, or empty to follow the score again.
export async function setTrainerTier(fd: FormData) {
  const me = await requireTrainerManager();
  const id = str(fd, "id");
  const tier = str(fd, "tier");
  if (!isUuid(id)) return { error: "Trainer not found." };
  if (tier && !isUuid(tier)) return { error: "Tier not found." };
  const [{ data: trainer }, { data: chosen }] = await Promise.all([
    db().from("trainers").select("full_name, tier_override").eq("id", id).maybeSingle(),
    tier ? db().from("tiers").select("name").eq("id", tier).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const t = trainer as { full_name: string; tier_override: string | null } | null;
  if (!t) return { error: "Trainer not found." };
  const name = (chosen as { name: string } | null)?.name;
  if (tier && !name) return { error: "That tier no longer exists. Refresh the page." };
  if ((t.tier_override ?? "") === tier) return { ok: "Nothing changed." };
  const { error } = await db().from("trainers").update({ tier_override: tier || null }).eq("id", id);
  if (error) return failed("setTrainerTier", error);
  await audit(me.id, "trainer_tier_set", null, { trainer: t.full_name, tier: name ?? "follows the score" });
  for (const p of ["/trainers", `/trainers/${id}`, `/trainers/${id}/edit`]) revalidatePath(p);
  return { ok: name ? `${t.full_name} is now ${name}.` : `${t.full_name}'s tier follows the score again.` };
}

export async function inviteTrainer(fd: FormData) {
  const me = await requireTrainerManager();
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Trainer not found." };
  return inviteTrainerById(me, id);
}

// Not exported: callers check requireTrainerManager() first. Creates or links the login and emails the trainer.
async function inviteTrainerById(me: { id: string; role: string }, id: string): Promise<{ ok: string } | { error: string }> {
  const { data } = await db().from("trainers").select("*").eq("id", id).maybeSingle();
  const t = data as { id: string; full_name: string; email: string | null; user_id: string | null } | null;
  if (!t) return { error: "Trainer not found." };
  if (!t.email) return { error: "Add the trainer's email to the profile first." };
  try {
    // An invited trainer keeps their login; a re-invite only sends a fresh link.
    const created = t.user_id ? null : await ensureAuthUser(t.email);
    const uid = t.user_id ?? created!.id;
    if (t.user_id) {
      // Profiles edited before emails moved with the login may point at an old sign-in address.
      const { data: authUser } = await db().auth.admin.getUserById(uid);
      if (authUser?.user && authUser.user.email?.toLowerCase() !== t.email) {
        const { data: taken } = await db().from("app_users").select("id").eq("email", t.email).neq("id", uid).maybeSingle();
        if (taken) return { error: "Another login already uses this trainer's email. Change the email on the profile first." };
        const { error: emailError } = await db().auth.admin.updateUserById(uid, { email: t.email, email_confirm: true });
        if (emailError) return failed("inviteTrainer email", emailError);
        await db().from("app_users").update({ email: t.email }).eq("id", uid);
      }
    }
    // A login blocked when someone was removed from the team must be able to sign in as a trainer.
    await db().auth.admin.updateUserById(uid, { ban_duration: "none" });
    const { data: existing } = await db().from("app_users").select("roles").eq("id", uid).maybeSingle();
    if (!t.user_id) {
      const { data: other } = await db().from("trainers").select("id").eq("user_id", uid).neq("id", id).maybeSingle();
      if (other) return { error: "That email's login is already linked to another trainer profile." };
      // Only an admin may attach the trainer pages to a team member's login.
      const staff = ((existing as { roles: string[] | null } | null)?.roles ?? []).some((r) => (STAFF_ROLES as readonly string[]).includes(r));
      if (staff && me.role !== "admin") return { error: "That email belongs to a team member. Ask an admin to link it." };
    }
    // A team member (e.g. the L&D director) keeps their role and simply gets the trainer pages too.
    if (!existing) {
      const { error } = await db().from("app_users").insert({ id: uid, email: t.email, full_name: t.full_name, role: "trainer" });
      if (error) return failed("inviteTrainer", error);
    }
    const { error } = await db().from("trainers").update({ user_id: uid, invited_at: new Date().toISOString() }).eq("id", id);
    if (error) return failed("inviteTrainer", error);
    // Someone who already signs in (a team member, or a trainer who has used their login) keeps their password.
    const { data: authUser } = await db().auth.admin.getUserById(uid);
    const hasLogin = !created?.isNew && (!!authUser?.user?.last_sign_in_at || ((existing as { roles: string[] | null } | null)?.roles ?? []).some((r) => (STAFF_ROLES as readonly string[]).includes(r)));
    if (hasLogin) {
      if (!(await sendTrainerAccess(t.email, t.full_name))) return { error: `Gmail refused the email to ${t.email}. Check the address and try again.` };
      await audit(me.id, "trainer_invited", null, { id, email: t.email, existing_login: true });
      revalidatePath(`/trainers/${id}`);
      return { ok: `${t.email} already has a login, so no new password is needed. They were emailed to sign in as usual and switch to Trainer view.` };
    }
    if (!(await sendInvite(t.email, t.full_name, "a Meska trainer"))) return { error: `Gmail refused the email to ${t.email}. Check the address and try again.` };
    await audit(me.id, "trainer_invited", null, { id, email: t.email });
  } catch (e) {
    console.error("[inviteTrainer]", e instanceof Error ? e.message : e);
    return { error: "The invitation couldn't be sent. Please try again." };
  }
  revalidatePath(`/trainers/${id}`);
  return { ok: `Invitation sent to ${t.email}.` };
}

// Admin only. A trainer with any booking stays (their name is on that history); everyone else can go.
// Their login is blocked unless it also belongs to a team member.
export async function deleteTrainer(fd: FormData) {
  const me = await requireRole("admin");
  const id = str(fd, "id");
  if (!isUuid(id)) return { error: "Trainer not found." };
  const { data } = await db().from("trainers").select("full_name, user_id, photo_path, cv_path").eq("id", id).maybeSingle();
  const t = data as { full_name: string; user_id: string | null; photo_path: string | null; cv_path: string | null } | null;
  if (!t) return { error: "Trainer not found." };
  const { count } = await db().from("bookings").select("id", { count: "exact", head: true }).eq("trainer_id", id);
  if (count) return { error: `${t.full_name} has ${count} booking${count > 1 ? "s" : ""}, so the profile can't be deleted. Reassign or remove those bookings first.` };
  const { count: shadowing } = await db().from("bookings").select("id", { count: "exact", head: true }).or(supportFilter(id));
  if (shadowing) return { error: `${t.full_name} is the co-facilitator or shadower of ${shadowing} training day${shadowing > 1 ? "s" : ""}, so the profile can't be deleted.` };
  for (const table of ["trainer_scores", "trainer_lookups", "availability"]) {
    const { error } = await db().from(table).delete().eq("trainer_id", id);
    if (error) return failed(`deleteTrainer ${table}`, error);
  }
  const { error } = await db().from("trainers").delete().eq("id", id);
  if (error) return error.code === "23503" ? { error: `${t.full_name} is still referenced by other records, so the profile can't be deleted.` } : failed("deleteTrainer", error);
  if (t.photo_path) await db().storage.from("photos").remove([t.photo_path]);
  if (t.cv_path) await db().storage.from("cvs").remove([t.cv_path]);
  if (t.user_id) {
    const { data: u } = await db().from("app_users").select("roles").eq("id", t.user_id).maybeSingle();
    const staff = ((u as { roles: string[] | null } | null)?.roles ?? []).some((r) => (STAFF_ROLES as readonly string[]).includes(r));
    if (!staff && t.user_id !== me.id) {
      const { error: banError } = await db().auth.admin.updateUserById(t.user_id, { ban_duration: "876000h" });
      if (banError) console.error("[deleteTrainer ban]", banError.message);
    }
  }
  await audit(me.id, "trainer_deleted", null, { id, name: t.full_name });
  revalidatePath("/trainers");
  redirect("/trainers");
}

type TrainerFile = "photo" | "cv";
const FILE_BUCKET = { photo: "photos", cv: "cvs" } as const;

// Files go straight from the browser to storage with a one-time signed URL (no server size limit).
export async function createTrainerFileUpload(trainerId: string, kind: TrainerFile, fileName: string) {
  if (!isUuid(trainerId) || (kind !== "photo" && kind !== "cv")) return { error: "Trainer not found." };
  await requireTrainerManager();
  const { data: exists } = await db().from("trainers").select("id").eq("id", trainerId).maybeSingle();
  if (!exists) return { error: "Trainer not found." };
  const lower = String(fileName).toLowerCase();
  const ext = kind === "photo" ? (lower.endsWith(".png") ? "png" : "jpg") : (lower.match(/\.(pdf|docx?)$/)?.[1] ?? "pdf");
  const path = `${trainerId}/${kind}-${Date.now()}.${ext}`;
  const { data, error } = await db().storage.from(FILE_BUCKET[kind]).createSignedUploadUrl(path);
  if (error) return failed("createTrainerFileUpload", error);
  return { path, token: data.token };
}

export async function saveTrainerFile(trainerId: string, kind: TrainerFile, path: string, fileName: string) {
  if (!isUuid(trainerId) || (kind !== "photo" && kind !== "cv")) return { error: "Trainer not found." };
  const me = await requireTrainerManager();
  // Only a path this app handed out for that trainer and kind.
  if (!new RegExp(`^${trainerId}/${kind}-\\d+\\.(png|jpg|pdf|docx?)$`).test(path)) return { error: "Invalid upload." };
  const col = kind === "photo" ? "photo_path" : "cv_path";
  const { data: old } = await db().from("trainers").select(col).eq("id", trainerId).maybeSingle();
  if (!old) return { error: "Trainer not found." };
  const { error } = await db().from("trainers").update(kind === "photo" ? { photo_path: path } : { cv_path: path, cv_name: String(fileName).slice(0, 200) }).eq("id", trainerId);
  if (error) return failed("saveTrainerFile", error);
  const prev = (old as Record<string, string | null> | null)?.[col];
  if (prev && prev !== path) await db().storage.from(FILE_BUCKET[kind]).remove([prev]);
  if (kind === "cv") await audit(me.id, "trainer_cv_uploaded", null, { id: trainerId, file: fileName });
  revalidatePath(`/trainers/${trainerId}`);
  revalidatePath(`/trainers/${trainerId}/edit`);
  return { ok: kind === "photo" ? "Photo updated." : "CV uploaded." };
}

/* ---------- Feedback import (admin only) ---------- */

type ArtifactSession = { group?: string; program?: string; title?: string; date?: string; trainers?: string[]; n?: number; delivery?: number | null; content?: number | null; days?: string };

export async function importFeedback(fd: FormData) {
  const me = await requireRole("admin");
  let text = str(fd, "json");
  const file = fd.get("file");
  if (file instanceof File && file.size > 4 * 1024 * 1024) return { error: "That file is over 4 MB. Upload just the scorecard's data (.json) instead." };
  if (!text && file instanceof File && file.size) text = await file.text();
  if (!text) return { error: "Paste the data or choose a file." };
  // Accept either the raw JSON or the whole scorecard HTML page (data lives in <script id="data">).
  const m = text.match(/<script[^>]*id="data"[^>]*>([\s\S]*?)<\/script>/);
  if (m) text = m[1];
  let sessions: ArtifactSession[];
  let delivered: Record<string, { total?: number }> = {};
  try {
    const parsed = JSON.parse(text);
    sessions = Array.isArray(parsed) ? parsed : parsed.sessions;
    delivered = (!Array.isArray(parsed) && parsed.delivered) || {};
    if (!Array.isArray(sessions)) throw new Error();
  } catch {
    return { error: "Couldn't read that data. Upload the scorecard page (.html) or its JSON." };
  }
  const score = (v: unknown) => (typeof v === "number" && v >= 0 && v <= 5 ? v : null);
  const isoDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
  const all = sessions
    .filter((s) => s && typeof s === "object")
    .flatMap((s) =>
      (Array.isArray(s.trainers) ? s.trainers : [])
        .filter((t): t is string => typeof t === "string" && !!t.trim())
        .slice(0, 1)
        .map((trainer) => ({
          trainer_name: trainer.trim(),
          client: s.group ?? null,
          program: [s.program, s.title, s.days ? `Day ${s.days}` : null].filter(Boolean).join(" · "),
          session_date: isoDate(s.date),
          responses: Number.isInteger(s.n) && s.n! >= 0 ? s.n! : 0,
          delivery: score(s.delivery),
          content: score(s.content),
          source_key: [trainer.trim(), s.group, s.title, s.date, s.days].join("|"),
        })),
    );
  // One row per key: the same session listed twice would make the whole upsert fail.
  const rows = [...new Map(all.map((r) => [r.source_key, r])).values()];
  if (!rows.length) return { error: "No sessions with a trainer were found." };
  const { error } = await db().from("feedback_sessions").upsert(rows, { onConflict: "source_key" });
  if (error) return failed("importFeedback", error);
  const totals = Object.entries(delivered && typeof delivered === "object" ? delivered : {})
    .filter(([name, v]) => name.trim() && typeof v?.total === "number" && Number.isInteger(v.total) && v.total >= 0)
    .map(([trainer_name, v]) => ({ trainer_name: trainer_name.trim(), total: v.total!, as_of: new Date().toISOString().slice(0, 10), imported_at: new Date().toISOString() }));
  if (totals.length) {
    const { error: totalsError } = await db().from("delivered_history").upsert(totals);
    if (totalsError) return failed("importFeedback delivered", totalsError);
  }
  await audit(me.id, "feedback_imported", null, { sessions: rows.length });
  revalidatePath("/admin/feedback");
  return { ok: `Imported ${rows.length} sessions. Feedback scores are updated on every trainer profile.` };
}

// Withdraws an access confirmation that hasn't been accepted yet.
export async function cancelAccessInvite(fd: FormData) {
  const me = await requireRole("admin");
  const id = str(fd, "id");
  const category = str(fd, "category");
  if (!isUuid(id) || !isCategory(category)) return { error: "Not found." };
  const { error } = await db().from("access_invites").delete().eq("user_id", id).eq("category", category).is("accepted_at", null);
  if (error) return failed("cancelAccessInvite", error);
  await audit(me.id, "team_admin_changed", null, { id, cancelled_invite: category });
  revalidatePath("/admin/users");
  redirect(`/admin/users/${id}?saved=1`);
}
