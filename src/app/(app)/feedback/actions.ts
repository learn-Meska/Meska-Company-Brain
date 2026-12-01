"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { audit } from "@/lib/notify";
import { reportUserIds } from "@/lib/feedback-sessions";

// Each admin turns on or off their own copy of every session's feedback.
export async function setFeedbackEmails(on: boolean) {
  const me = await requireRole("admin");
  const others = (await reportUserIds()).filter((id) => id !== me.id);
  const { error } = await db().from("settings").upsert({ key: "feedback_report", value: { user_ids: on === true ? [...others, me.id] : others } });
  if (error) return { error: "Couldn't save. Please try again." };
  await audit(me.id, "feedback_email_changed", null, { on: on === true });
  revalidatePath("/feedback");
  return { ok: on === true ? "You'll get every session's feedback by email." : "You won't get feedback emails." };
}
