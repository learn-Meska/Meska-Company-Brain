import "server-only";
import { sendEmail, siteUrl } from "./email";
import { todayISO } from "./format";
import { audit } from "./notify";
import { findClashes, OVERLAP_ALERTS, overlapEmail, type Clash, type OverlapSlot } from "./overlap-alerts";
import { getSetting } from "./scoring";
import { db, fetchAll } from "./supabase";

type Day = { id: string; program_name: string; day_number: number; date: string; start_time: string; end_time: string; status: string; trainer_id: string | null; cofacilitator_id: string | null; shadower_id: string | null; deals: { company_name: string | null } | null };
type Session = { id: string; program: string; cohort: string; session: string; date: string; start_time: string; end_time: string; status: string | null; trainer_id: string | null; trainer_name: string | null; cofacilitator_id: string | null; shadower_ids: string[] | null };

// Every upcoming B2B day and B2C session, one slot per person on it.
async function upcomingSlots(today: string): Promise<OverlapSlot[]> {
  const [days, sessions] = await Promise.all([
    fetchAll<Day>((f, t) => db().from("bookings").select("id, program_name, day_number, date, start_time, end_time, status, trainer_id, cofacilitator_id, shadower_id, deals(company_name)").gte("date", today).not("status", "in", "(cancelled,rejected,declined)").order("id").range(f, t)),
    fetchAll<Session>((f, t) => db().from("b2c_sessions").select("id, program, cohort, session, date, start_time, end_time, status, trainer_id, trainer_name, cofacilitator_id, shadower_ids").gte("date", today).order("id").range(f, t)),
  ]);
  if (days.error || sessions.error) throw new Error("couldn't read the sessions");
  const ids = new Set<string>();
  for (const d of days.data) [d.trainer_id, d.cofacilitator_id, d.shadower_id].forEach((x) => x && ids.add(x));
  for (const s of sessions.data) [s.trainer_id, s.cofacilitator_id, ...(s.shadower_ids ?? [])].forEach((x) => x && ids.add(x));
  const { data: people } = ids.size ? await db().from("trainers").select("id, full_name").in("id", [...ids]) : { data: [] };
  const name = new Map(((people ?? []) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));

  const slots: OverlapSlot[] = [];
  const add = (base: Omit<OverlapSlot, "person" | "personName" | "role">, id: string | null, role: OverlapSlot["role"]) => {
    if (id) slots.push({ ...base, person: id, personName: name.get(id) ?? "Unknown trainer", role });
  };
  for (const d of days.data) {
    const base = { kind: "b2b" as const, id: d.id, date: d.date, start: d.start_time, end: d.end_time, status: d.status, title: `${d.deals?.company_name ? `${d.deals.company_name} — ` : ""}${d.program_name} — Day ${d.day_number}` };
    add(base, d.trainer_id, "trainer");
    add(base, d.cofacilitator_id, "co-facilitator");
    add(base, d.shadower_id, "shadower");
  }
  for (const s of sessions.data) {
    if (s.status === "cancelled") continue;
    const base = { kind: "b2c" as const, id: s.id, date: s.date, start: s.start_time, end: s.end_time, status: s.status ?? "scheduled", title: `${s.program} ${s.cohort} — ${s.session}` };
    if (s.trainer_id) add(base, s.trainer_id, "trainer");
    else if (s.trainer_name?.trim()) slots.push({ ...base, person: `name:${s.trainer_name.trim().toLowerCase()}`, personName: s.trainer_name.trim(), role: "trainer" });
    add(base, s.cofacilitator_id, "co-facilitator");
    for (const x of s.shadower_ids ?? []) add(base, x, "shadower");
  }
  return slots;
}

// Called every 5 minutes by /api/cron/feedback-reports. Emails each new clash once (an `overlap_alerted` audit row per
// clash key, written before sending so an overlapping run doesn't send it again). `dry` returns what would be sent.
export async function sendOverlapAlerts({ dry = false } = {}) {
  const today = todayISO();
  const clashes = findClashes(await upcomingSlots(today));
  if (!clashes.length) return { clashes: 0, sent: 0, new: [] as Clash[] };

  const { data: done } = await db().from("audit_log").select("details").eq("action", "overlap_alerted").gte("details->>date", today).limit(5000);
  const sentKeys = new Set(((done ?? []) as { details: { key?: string } | null }[]).map((r) => r.details?.key).filter(Boolean));
  const fresh = clashes.filter((c) => !sentKeys.has(c.key));
  if (!fresh.length || dry) return { clashes: clashes.length, sent: 0, new: fresh, ...(dry && fresh.length ? { email: overlapEmail(fresh, siteUrl()) } : {}) };

  for (const c of fresh) await audit(null, "overlap_alerted", c.a.kind === "b2b" ? c.a.id : c.b.kind === "b2b" ? c.b.id : null, { key: c.key, date: c.date, person: c.personName, sessions: [c.a.title, c.b.title] });
  const cfg = { ...OVERLAP_ALERTS, ...(await getSetting("overlap_alerts", OVERLAP_ALERTS)) };
  if (!cfg.to.length) return { clashes: clashes.length, sent: 0, new: fresh };
  const e = overlapEmail(fresh, siteUrl());
  const ok = await sendEmail(cfg.to.join(", "), e.subject, e.html, [], cfg.cc.length ? { cc: cfg.cc.join(", ") } : {});
  return { clashes: clashes.length, sent: ok ? 1 : 0, new: fresh };
}
