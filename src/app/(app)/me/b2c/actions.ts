"use server";

import { revalidatePath } from "next/cache";
import { requireTrainer } from "@/lib/auth";
import { B2C_SESSION_SELECT, b2cTitle, b2cWhen, b2cWhere, type B2CSessionRow } from "@/lib/b2c-confirm";
import { esc } from "@/lib/email";
import { isUuid } from "@/lib/format";
import { audit, notify, usersWithRoles } from "@/lib/notify";
import { db } from "@/lib/supabase";

// The trainer confirms B2C sessions, or declines them with a reason (they go back to "Needs trainer").
// Admins and Training Excellence hear the answer.
export async function respondB2C(ids: string[], accept: boolean, comment: string) {
  const me = await requireTrainer();
  if (!Array.isArray(ids) || !ids.length || !ids.every(isUuid)) return { error: "Session not found." };
  const reason = String(comment ?? "").trim();
  if (!accept && !reason) return { error: "Please tell us why you can't take it." };
  if (reason.length > 2000) return { error: "Please keep the comment under 2,000 characters." };
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("b2c_sessions")
    .update(
      accept
        ? { status: "confirmed", trainer_responded_at: now, trainer_comment: reason || null }
        : { status: "needs_trainer", trainer_id: null, trainer_name: null, trainer_asked_at: null, trainer_responded_at: now, trainer_comment: `${me.full_name} declined: ${reason}` },
    )
    .in("id", ids)
    .eq("trainer_id", me.trainer_id)
    .eq("status", "awaiting_trainer")
    .select(B2C_SESSION_SELECT);
  if (error) return { error: "That didn't go through. Please try again." };
  const done = (data ?? []) as B2CSessionRow[];
  if (!done.length) return { error: "These sessions no longer need a response." };
  done.sort((a, b) => a.date.localeCompare(b.date));
  for (const s of done) await audit(me.id, accept ? "b2c_confirmed" : "b2c_declined", null, { session: s.id, title: b2cTitle(s), comment: reason || undefined });
  const n = done.length;
  const what = n === 1 ? b2cTitle(done[0]) : `${n} B2C sessions`;
  await notify(await usersWithRoles("approver", "admin"), {
    title: accept ? `${me.full_name} confirmed ${what}` : `${me.full_name} declined ${what} — trainer needed`,
    body: accept ? done.map((s) => `${s.session} ${s.cohort}`).join(" · ") : `Reason: ${reason}`,
    link: "/admin/b2c",
    email: {
      subject: accept ? `Confirmed: ${me.full_name} will deliver ${what}` : `Action needed: ${me.full_name} declined ${what} — a new trainer is needed`,
      heading: accept ? "The trainer confirmed" : "The trainer declined",
      intro: accept
        ? `<b>${esc(me.full_name)}</b> confirmed they will deliver ${n === 1 ? "this session" : "these sessions"}.`
        : `<b>${esc(me.full_name)}</b> can't deliver ${n === 1 ? "this session" : "these sessions"}. ${n === 1 ? "It's" : "They're"} back to <b>Needs trainer</b>.`,
      rows: [
        ...done.map((s) => [s.session, `${esc(`${s.program} ${s.cohort}`)}<br>${esc(b2cWhen(s))} · ${esc(b2cWhere(s))}`] as [string, string]),
        ...(reason ? [[accept ? "Comment" : "Reason", esc(reason)] as [string, string]] : []),
      ],
      next: accept ? ["Nothing to do: the session is confirmed on the calendar."] : ["Pick another trainer for the session and upload the B2C sheet again. The new trainer is then emailed to confirm."],
      button: "Open B2C sessions",
    },
  });
  revalidatePath("/me");
  revalidatePath("/me/b2c");
  revalidatePath("/me/calendar");
  revalidatePath("/calendar");
  revalidatePath("/admin/b2c");
  return { ok: accept ? `Thank you, ${n === 1 ? "the session is" : `${n} sessions are`} confirmed.` : "Your response was sent." };
}
