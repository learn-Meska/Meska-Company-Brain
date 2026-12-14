"use server";

import { after } from "next/server";
import { sendShootingAlerts } from "@/lib/shooting-alerts";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { esc } from "@/lib/email";
import { fmtDate, fmtTime, isUuid, todayISO, trainerTitle } from "@/lib/format";
import { editsLocation, readWhere, sameWhere, whereEditable } from "@/lib/location-edit";
import { audit, BOOKING_SELECT, notify, userById, type BookingRow } from "@/lib/notify";
import { helpers } from "@/lib/phase";
import { seesDealOf } from "@/lib/team-people";
import { db } from "@/lib/supabase";

// The location and Zoom link of a training day, or of every upcoming day of the training ("all").
// The trainer, co-facilitator and shadowers of the changed days are told by email.
export async function setTrainingLocation(fd: FormData): Promise<{ error: string } | { ok: string }> {
  after(sendShootingAlerts); // a day with a shooting booked warns the shooting crew at once
  const me = await requireRole("admin", "approver", "operations");
  if (!editsLocation(me)) return { error: "You can't change the location." };
  const id = String(fd.get("id") ?? "");
  if (!isUuid(id)) return { error: "Training not found." };
  const where = readWhere(fd.get("location"), fd.get("meeting_link"));
  if ("error" in where) return where;
  const { data } = await db().from("bookings").select(BOOKING_SELECT).eq("id", id).maybeSingle();
  const b = data as (BookingRow & { meeting_link: string | null }) | null;
  if (!b || !(await seesDealOf(me, b.created_by))) return { error: "Training not found." };
  const today = todayISO();
  let days = [b];
  if (fd.get("scope") === "all" && (b.deal_id || b.batch_id)) {
    const q = db().from("bookings").select(BOOKING_SELECT);
    const { data: all } = await (b.deal_id ? q.eq("deal_id", b.deal_id) : q.eq("batch_id", b.batch_id!)).order("date");
    days = (all ?? []) as typeof days;
  }
  days = days.filter((d) => whereEditable(d, today) && !sameWhere(d, where));
  if (!days.length) return whereEditable(b, today) ? { ok: "Nothing changed." } : { error: "Only upcoming days that aren't delivered can be changed." };
  const { data: saved, error } = await db()
    .from("bookings")
    .update({ location: where.location, meeting_link: where.meeting_link })
    .in("id", days.map((d) => d.id))
    .in("status", ["needs_trainer", "awaiting_trainer", "confirmed"])
    .is("finished_at", null)
    .select("id");
  if (error) return { error: "Couldn't save. Please try again." };
  const done = days.filter((d) => saved?.some((s) => s.id === d.id));
  for (const d of done)
    await audit(me.id, "location_changed", d.id, { from: d.location, to: where.location, link_from: d.meeting_link, link_to: where.meeting_link });

  // everyone delivering the changed days, one email each
  const people = new Map<string, typeof done>();
  for (const d of done) for (const t of [d.trainer_id, ...helpers(d)]) if (t && d.status !== "needs_trainer") people.set(t, [...(people.get(t) ?? []), d]);
  if (people.size) {
    const { data: ts } = await db().from("trainers").select("id, full_name, email, user_id").in("id", [...people.keys()]);
    for (const t of (ts ?? []) as { id: string; full_name: string; email: string | null; user_id: string | null }[]) {
      const to = t.user_id ? await userById(t.user_id) : t.email ? { id: "", email: t.email, full_name: t.full_name } : null;
      const list = people.get(t.id)!;
      const first = list[0];
      await notify([to], {
        title: `New location for ${trainerTitle(first)}${list.length > 1 ? ` and ${list.length - 1} more day${list.length > 2 ? "s" : ""}` : ""}`,
        body: where.location ?? (where.meeting_link ? "Online" : "To be confirmed"),
        link: first.trainer_id === t.id ? `/me/bookings/${first.id}` : "/me/calendar",
        email: {
          subject: `Location update: ${first.program_name}${list.length > 1 ? ` (${list.length} days)` : ` on ${fmtDate(first.date, { day: "numeric", month: "long" })}`}`,
          heading: "Where your training happens has changed",
          intro: `The location${where.meeting_link ? " and Zoom link" : ""} of the training below ${list.length > 1 ? "were" : "was"} updated.`,
          rows: [
            ["Training", esc(first.program_name)],
            ["Day" + (list.length > 1 ? "s" : ""), list.map((d) => esc(`Day ${d.day_number} · ${fmtDate(d.date)} · ${fmtTime(d.start_time)} – ${fmtTime(d.end_time)}`)).join("<br>")],
            ["Location", esc(where.location ?? "To be confirmed")],
            ...(where.meeting_link ? [["Zoom link", `<a href="${esc(where.meeting_link)}">${esc(where.meeting_link)}</a>`] as [string, string]] : []),
          ],
          next: ["Nothing else changed. Plan to be there (or join the link) at the usual time."],
          button: "Open my calendar",
        },
      });
    }
  }
  for (const d of done) revalidatePath(`/bookings/${d.id}`);
  revalidatePath("/calendar");
  revalidatePath("/me/calendar");
  return { ok: `Saved for ${done.length} day${done.length > 1 ? "s" : ""}${people.size ? ". The trainer" + (people.size > 1 ? "s were" : " was") + " told" : ""}.` };
}
