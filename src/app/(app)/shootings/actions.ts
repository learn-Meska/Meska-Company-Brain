"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { isUuid, todayISO } from "@/lib/format";
import { audit } from "@/lib/notify";
import { booksShooting, isShootingKind, shootingProblem } from "@/lib/shooting";
import { db } from "@/lib/supabase";

// Books (on = "1") or takes off a video shooting on one B2B training day or B2C session. Only company admins and the
// logins "Book shooting" was ticked for. Changes to that day later email them (src/lib/shooting-alerts.ts).
export async function setShooting(fd: FormData): Promise<{ error: string } | { ok: string }> {
  const me = await requireUser();
  if (!booksShooting(me)) return { error: "You can't book shootings." };
  const kind = fd.get("kind");
  const id = fd.get("id");
  const on = fd.get("on") === "1";
  if (!isShootingKind(kind) || !isUuid(id)) return { error: "That day wasn't found." };
  const table = kind === "b2b" ? "bookings" : "b2c_sessions";
  const { data } = await db()
    .from(table)
    .select(kind === "b2b" ? "id, date, status, shooting_booked_at, title:program_name, day_number" : "id, date, status, shooting_booked_at, title:program, cohort, session")
    .eq("id", id)
    .maybeSingle();
  const day = data as { id: string; date: string; status: string; shooting_booked_at: string | null; title: string; day_number?: number; cohort?: string; session?: string } | null;
  if (!day) return { error: "That day wasn't found." };
  if (on) {
    if (day.shooting_booked_at) return { ok: "A shooting is already booked on this day." };
    const problem = shootingProblem(day, todayISO());
    if (problem) return { error: problem };
  } else if (!day.shooting_booked_at) return { ok: "No shooting is booked on this day." };

  const { data: changed } = await db()
    .from(table)
    .update(on ? { shooting_booked_at: new Date().toISOString(), shooting_booked_by: me.id } : { shooting_booked_at: null, shooting_booked_by: null })
    .eq("id", id)
    .eq("status", day.status)
    .select("id");
  if (!changed?.length) return { error: "This day changed meanwhile. Refresh and try again." };

  const title = kind === "b2b" ? `${day.title} — Day ${day.day_number}` : `${day.title} ${day.cohort ?? ""} — ${day.session ?? ""}`.replace(/\s+/g, " ").trim();
  await audit(me.id, on ? "shooting_booked" : "shooting_cancelled", kind === "b2b" ? id : null, kind === "b2b" ? { program: title } : { session: id, title });
  revalidatePath("/shootings");
  revalidatePath("/calendar");
  return { ok: on ? "Shooting booked. You'll get an urgent email if this day changes." : "Shooting cancelled." };
}
