import "server-only";
import { db } from "./supabase";
import { followsEverything, getsEmails } from "./team-access";
import { emailLayout, esc, sendEmail, siteUrl, type Attachment, type EmailRow, type TrainingStep } from "./email";
import { fmtDate, fmtTime, programVisible, STATUS_LABEL } from "./format";

type Recipient = { id: string; email: string; full_name: string };

// A login can hold several roles, so match on any of them.
// Everyone with any of these roles who should get the team's messages: company admins always, portal members
// only with their portal's "Get emails" access (portal admins have it).
// Whatever goes to Training Excellence also goes to Growth logins with "Follow every training".
export async function usersWithRoles(...roles: string[]): Promise<Recipient[]> {
  const follow = roles.includes("approver");
  const { data } = await db().from("app_users").select("id, email, full_name, roles, team_admin_of, permissions").overlaps("roles", follow ? [...roles, "growth"] : roles);
  type Row = Recipient & { roles: string[] | null; team_admin_of: string[] | null; permissions: string[] | null };
  return ((data ?? []) as Row[])
    .filter((u) => roles.some((r) => (u.roles ?? []).includes(r) && getsEmails(u, r)) || (follow && followsEverything(u)))
    .map(({ id, email, full_name }) => ({ id, email, full_name }));
}

// Growth logins with "Follow every training", for steps Training Excellence isn't told about (content approvals).
export async function growthFollowers(): Promise<Recipient[]> {
  const { data } = await db().from("app_users").select("id, email, full_name, roles, team_admin_of, permissions").contains("roles", ["growth"]);
  type Row = Recipient & { roles: string[] | null; team_admin_of: string[] | null; permissions: string[] | null };
  return ((data ?? []) as Row[]).filter(followsEverything).map(({ id, email, full_name }) => ({ id, email, full_name }));
}

export async function userWithRole(id: string | null | undefined, role: string): Promise<Recipient | null> {
  if (!id) return null;
  const { data } = await db().from("app_users").select("id, email, full_name").eq("id", id).contains("roles", [role]).maybeSingle();
  return (data as Recipient | null) ?? null;
}

// A team member who still has team access (a removed member keeps their row, with no roles).
export async function staffById(id: string | null | undefined): Promise<Recipient | null> {
  if (!id) return null;
  const { data } = await db().from("app_users").select("id, email, full_name, roles").eq("id", id).maybeSingle();
  const u = data as (Recipient & { roles: string[] | null }) | null;
  return u && (u.roles ?? []).length ? { id: u.id, email: u.email, full_name: u.full_name } : null;
}

export async function userById(id: string | null | undefined): Promise<Recipient | null> {
  if (!id) return null;
  const { data } = await db().from("app_users").select("id, email, full_name").eq("id", id).maybeSingle();
  return (data as Recipient | null) ?? null;
}

// heading: one line saying what happened; step: where the training stands; next: what happens next or what to do.
export type NotifyEmail = {
  subject: string;
  heading?: string;
  step?: TrainingStep;
  intro: string;
  rows?: EmailRow[];
  content?: string;
  contentLabel?: string;
  extra?: string;
  next?: string[];
  button?: string;
  attachments?: Attachment[];
};

// In-app bell notification plus (optionally) an email to each recipient.
// Resolves to false when there was nobody to reach or an email failed to send.
export async function notify(
  recipients: (Recipient | null | undefined)[],
  n: { title: string; body?: string; link?: string; email?: NotifyEmail },
) {
  const unique = [...new Map(recipients.filter((r): r is Recipient => !!r).map((r) => [r.id || r.email, r])).values()];
  if (!unique.length) return false;
  // Trainers who haven't accepted their invite yet have no account, so they only get the email.
  const inApp = unique.filter((r) => r.id);
  if (inApp.length) {
    await db()
      .from("notifications")
      .insert(inApp.map((r) => ({ user_id: r.id, title: n.title, body: n.body ?? null, link: n.link ?? null })));
  }
  if (n.email) {
    const e = n.email;
    const sent = await Promise.all(
      unique.map((r) =>
        sendEmail(
          r.email,
          e.subject,
          emailLayout({
            greeting: `Dear ${r.full_name.split(" ")[0]},`,
            heading: e.heading,
            step: e.step,
            intro: e.intro,
            rows: e.rows,
            next: e.next,
            content: e.content,
            contentLabel: e.contentLabel,
            extra: e.extra,
            button: n.link ? { label: e.button ?? "Open in the system", url: siteUrl() + n.link } : undefined,
          }),
          e.attachments,
        ),
      ),
    );
    return sent.every(Boolean);
  }
  return true;
}

export async function audit(actorId: string | null, action: string, bookingId: string | null, details?: unknown) {
  await db().from("audit_log").insert({ actor_id: actorId, action, booking_id: bookingId, details: details ?? null });
}

export type BookingRow = {
  id: string;
  batch_id: string | null;
  // the New deal this day belongs to (value, proposal, participants); null for requests made before deals existed
  deal_id: string | null;
  program_name: string;
  day_number: number;
  trainer_id: string | null;
  // optional people besides the trainer (src/lib/phase.ts SUPPORT; no foreign keys, see the migrations)
  cofacilitator_id?: string | null;
  shadower_ids?: string[] | null;
  // up to two backup trainers, in order (src/lib/backup-rules.ts)
  backup_ids?: string[] | null;
  // assigned although they were on another training at that time
  trainer_forced?: boolean;
  same_trainer_pref: boolean;
  date: string;
  start_time: string;
  end_time: string;
  slots: string[];
  location: string | null;
  // the Zoom (meeting) link of an online day
  meeting_link?: string | null;
  // client point of contact, the same on every day of a request (never shown to trainers)
  contact_name: string | null;
  contact_email: string | null;
  contact_mobile: string | null;
  audience_id: string | null;
  function_id: string | null;
  industry_id: string | null;
  skill_ids: string[];
  content: string;
  status: string;
  created_by: string | null;
  approver_id: string | null;
  approver_comment: string | null;
  decided_at: string | null;
  trainer_comment: string | null;
  trainer_responded_at: string | null;
  cancel_reason: string | null;
  brief: string | null;
  brief_submitted_at: string | null;
  delivery_report?: unknown;
  feedback_token: string;
  finished_at: string | null;
  feedback_summary_sent_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  trainers?: { id: string; full_name: string; email: string | null; user_id: string | null };
  audience?: { name: string } | null;
  func?: { name: string } | null;
  industry?: { name: string } | null;
};

export const BOOKING_SELECT =
  "*, trainers(id, full_name, email, user_id), audience:lookups!bookings_audience_id_fkey(name), func:lookups!bookings_function_id_fkey(name), industry:lookups!bookings_industry_id_fkey(name)";

// forTrainer hides the program name until 2 days before the training.
export function bookingRows(b: BookingRow, forTrainer = false): EmailRow[] {
  const program = forTrainer && !programVisible(b) ? `Shared 2 days before the training — Day ${b.day_number}` : `${esc(b.program_name)} — Day ${b.day_number}`;
  return [
    ["Program", program],
    ["Date", esc(fmtDate(b.date))],
    ["Time", `${fmtTime(b.start_time)} – ${fmtTime(b.end_time)}`],
    ["Location", esc(b.location || "To be confirmed")],
    ...(b.meeting_link ? [["Zoom link", `<a href="${esc(b.meeting_link)}">${esc(b.meeting_link)}</a>`] as EmailRow] : []),
    ["Industry", esc(b.industry?.name ?? "—")],
    // New deals have no function or audience level (the audience is the participant list), so those rows are left out.
    ...(b.func ? [["Function", esc(b.func.name)] as EmailRow] : []),
    ...(b.audience ? [["Audience level", esc(b.audience.name)] as EmailRow] : []),
    ["Status", esc(STATUS_LABEL[b.status] ?? b.status)],
  ];
}

// Where a training day stands, for the step tracker at the top of its emails.
export function stepFor(b: Pick<BookingRow, "status"> & { finished_at?: string | null }): TrainingStep {
  if (b.finished_at) return "delivered";
  if (b.status === "confirmed") return "confirmed";
  if (b.status === "awaiting_trainer" || b.status === "pending_approval") return "assigned";
  return "requested";
}

export async function trainerRecipient(b: BookingRow): Promise<Recipient | null> {
  if (b.trainers?.user_id) return userById(b.trainers.user_id);
  if (b.trainers?.email) return { id: "", email: b.trainers.email, full_name: b.trainers.full_name };
  return null;
}
