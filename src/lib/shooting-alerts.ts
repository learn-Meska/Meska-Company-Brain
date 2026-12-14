import "server-only";
import { db } from "./supabase";
import { emailLayout, esc, sendEmail, siteUrl } from "./email";
import { fmtDateTime } from "./format";
import { getSetting } from "./scoring";
import { shootingChanges, shootingTitle, type ShootingKind, type ShootingSnapshot } from "./shooting";

type AlertRow = { id: string; kind: ShootingKind; session_id: string; change: "changed" | "deleted"; before: ShootingSnapshot; after: ShootingSnapshot | null; created_at: string };

// Who made the change: the newest audit row for that day written within a minute of the change. A change made
// straight in the database has none.
async function changedBy(a: AlertRow) {
  const from = new Date(new Date(a.created_at).getTime() - 5_000).toISOString();
  const to = new Date(new Date(a.created_at).getTime() + 60_000).toISOString();
  let q = db().from("audit_log").select("actor_id, created_at").gte("created_at", from).lte("created_at", to).not("actor_id", "is", null);
  q = a.kind === "b2b" ? q.eq("booking_id", a.session_id) : q.eq("details->>session", a.session_id);
  const { data } = await q.order("created_at", { ascending: true }).limit(1);
  const actorId = (data as { actor_id: string }[] | null)?.[0]?.actor_id;
  if (!actorId) return null;
  const { data: u } = await db().from("app_users").select("full_name").eq("id", actorId).maybeSingle();
  return (u as { full_name: string } | null)?.full_name ?? null;
}

// Sends every queued shooting alert as an URGENT email to settings.shooting_alerts.user_ids. Called right after the
// app changes a day, and every 5 minutes by /api/cron/feedback-reports for anything left (or changed outside the app).
export async function sendShootingAlerts() {
  const { data: queued } = await db().from("shooting_alerts").select("id").is("sent_at", null).order("created_at").limit(50);
  if (!queued?.length) return 0;
  // claim them so an overlapping run doesn't send them too
  const { data: claimed } = await db()
    .from("shooting_alerts")
    .update({ sent_at: new Date().toISOString() })
    .in("id", (queued as { id: string }[]).map((r) => r.id))
    .is("sent_at", null)
    .select("id, kind, session_id, change, before, after, created_at");
  const alerts = ((claimed ?? []) as AlertRow[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (!alerts.length) return 0;

  const { user_ids = [] } = await getSetting<{ user_ids?: string[] }>("shooting_alerts", {});
  const { data: people } = user_ids.length ? await db().from("app_users").select("email, full_name").in("id", user_ids) : { data: [] };
  const to = (people ?? []) as { email: string; full_name: string }[];
  if (!to.length) return 0;

  let sent = 0;
  for (const a of alerts) {
    const changes = shootingChanges(a.change, a.before, a.after);
    if (!changes.length) continue;
    const title = shootingTitle(a.kind, a.before);
    const who = await changedBy(a);
    const cancelled = a.change === "deleted" || a.after?.status === "cancelled";
    const link = a.change === "deleted" ? "/shootings" : a.kind === "b2b" ? `/bookings/${a.session_id}` : `/b2c/${a.session_id}`;
    const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #FCA5A5;border-radius:10px;border-collapse:separate;margin-bottom:18px">
<tr style="background:#FEF2F2"><td style="padding:8px 12px;font-size:12px;color:#991B1B;font-weight:700">What changed</td><td style="padding:8px 12px;font-size:12px;color:#991B1B;font-weight:700">Before</td><td style="padding:8px 12px;font-size:12px;color:#991B1B;font-weight:700">Now</td></tr>
${changes.map(([k, f, t]) => `<tr><td style="padding:8px 12px;border-top:1px solid #FEE2E2;font-size:13px;color:#5E6B82">${esc(k)}</td><td style="padding:8px 12px;border-top:1px solid #FEE2E2;font-size:13px;color:#5E6B82;text-decoration:line-through">${esc(f)}</td><td style="padding:8px 12px;border-top:1px solid #FEE2E2;font-size:14px;font-weight:700;color:#B91C1C">${esc(t)}</td></tr>`).join("")}
</table>`;
    const subject = `URGENT: ${cancelled ? "shooting day cancelled" : "shooting day changed"} — ${title}`;
    for (const r of to) {
      const ok = await sendEmail(
        r.email,
        subject,
        emailLayout({
          greeting: `Dear ${r.full_name.split(" ")[0]},`,
          heading: `URGENT: a day with a shooting booked has ${cancelled ? "been cancelled" : "changed"}`,
          intro: `<b>${esc(title)}</b> has a video shooting booked. It was ${cancelled ? "cancelled" : "changed"} ${who ? `by <b>${esc(who)}</b>` : "in the system"} on ${esc(fmtDateTime(a.created_at))}.`,
          extra: table,
          next: ["Tell the shooting crew about this change now.", cancelled ? "Cancel or move the shooting with the crew." : "Check the new details with the crew before they go."],
          button: { label: "Open the day", url: siteUrl() + link },
        }),
      );
      if (ok) sent++;
    }
  }
  return sent;
}
