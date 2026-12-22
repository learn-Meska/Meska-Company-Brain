import Link from "next/link";
import { notFound } from "next/navigation";
import { setB2CLocation, setB2CSupport } from "../actions";
import { LocationCard } from "@/components/location-card";
import { editsLocation, whereEditable } from "@/lib/location-edit";
import { B2CTicket, B2C_TICKET_SELECT, type B2CTicketRow } from "@/components/b2c-ticket";
import { B2CTrainerCard } from "@/components/b2c-trainer-card";
import { RecordSession } from "@/components/record-session";
import { SupportCard, type SupportOption } from "@/components/support-card";
import { can, requireUser } from "@/lib/auth";
import { trainerStatusesFor } from "@/lib/availability";
import { b2cHelpers, b2cSupportOf } from "@/lib/b2c-assign";
import { seesB2CTicket } from "@/lib/b2c-ticket";
import { b2cUploadProblem, deletesB2CFiles } from "@/lib/b2c-files";
import { fmtDateTime, hoursOverlap, isUuid, todayISO } from "@/lib/format";
import { mayRecord, recordable, recordingWindow } from "@/lib/recording";
import { SUPPORT, SUPPORT_ROLES, type SupportRole } from "@/lib/phase";
import { supportNames } from "@/lib/support";
import { db } from "@/lib/supabase";

type Log = { id: string; action: string; details: Record<string, unknown> | null; created_at: string; app_users: { full_name: string } | null };

// What happened, in words, for the history list.
function logLine(l: Log) {
  const d = l.details ?? {};
  const who = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
  switch (l.action) {
    case "b2c_trainer_assigned": return `assigned ${who("trainer")} as trainer`;
    case "b2c_trainer_changed": return `changed the trainer from ${who("previous")} to ${who("trainer")}`;
    case "b2c_trainer_removed": return `removed the trainer ${who("previous")}`;
    case "b2c_cofacilitator_assigned": return `chose ${who("cofacilitator")} as co-facilitator`;
    case "b2c_cofacilitator_removed": return `removed the co-facilitator ${who("cofacilitator")}`;
    case "b2c_shadower_assigned": return `added ${who("shadower")} as shadower`;
    case "b2c_shadower_removed": return `removed the shadower ${who("shadower")}`;
    case "b2c_confirmed": return "confirmed the session";
    case "b2c_declined": return "declined the session";
    case "b2c_location_changed": return `changed the location to ${who("to") || "to be confirmed"}${who("link_to") ? " (with a Zoom link)" : ""}`;
    case "b2c_content_uploaded": return `shared content: ${who("file")}`;
    case "b2c_content_removed": return `removed content: ${who("file")}`;
    case "b2c_audio_uploaded": return `added audio: ${who("file")}`;
    case "b2c_audio_removed": return `removed audio: ${who("file")}`;
    default: return l.action.replace(/^b2c_/, "").replace(/_/g, " ");
  }
}

// A B2C session's ticket, opened from the calendar: the booking team sees every session and, with the assign
// access, picks its trainer, co-facilitator and shadowers; a trainer sees their own.
export default async function B2CSessionPage({ params }: PageProps<"/b2c/[id]">) {
  const me = await requireUser();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { data } = await db().from("b2c_sessions").select(B2C_TICKET_SELECT).eq("id", id).maybeSingle();
  const s = data as B2CTicketRow | null;
  if (!s || !seesB2CTicket(me, s.trainer_id)) notFound();
  const team = can(me, "te.dashboard");
  const manage = can(me, "te.assign") && s.status !== "cancelled";
  const past = s.date < todayISO();

  let trainerCard = null;
  let supportCard = null;
  if (manage) {
    const [statuses, people] = await Promise.all([
      trainerStatusesFor([{ id: s.id, date: s.date, start: s.start_time.slice(0, 5), end: s.end_time.slice(0, 5) }]),
      supportNames([s]),
    ]);
    // where each trainer already is at this time (B2B days), so the lists can say so
    const day = statuses.days[0];
    const busy = new Map<string, string>();
    if (day.slots.length) {
      const { data: locks } = await db().from("booking_locks").select("trainer_id, bookings(program_name, day_number, start_time, end_time)").eq("date", s.date).in("slot", day.slots);
      for (const l of (locks ?? []) as unknown as { trainer_id: string; bookings: { program_name: string; day_number: number; start_time: string; end_time: string } | null }[])
        if (l.bookings && hoursOverlap(s.start_time, s.end_time, l.bookings)) busy.set(l.trainer_id, `${l.bookings.program_name} — Day ${l.bookings.day_number}`);
    }
    const note = (tid: string) => (busy.has(tid) ? `also on ${busy.get(tid)} at this time` : day.status[tid] === "free" ? "available" : "availability not added");
    const option = (t: { id: string; full_name: string }): SupportOption => ({ id: t.id, full_name: t.full_name, note: note(t.id) });
    const onSession = [s.trainer_id, ...b2cHelpers(s)];
    trainerCard = (
      <B2CTrainerCard
        id={s.id}
        past={past}
        current={s.trainer_id ? { id: s.trainer_id, name: s.trainer_name ?? "Trainer" } : null}
        options={statuses.trainers.filter((t) => t.id === s.trainer_id || !b2cHelpers(s).includes(t.id)).map(option)}
      />
    );
    const role = (r: SupportRole) => {
      const ids = b2cSupportOf(s, r);
      return {
        current: ids.map((x) => ({ id: x, name: people.get(x) ?? SUPPORT[r].label })),
        options: statuses.trainers.filter((t) => t.canSupport[r] && ((!SUPPORT[r].many && ids.includes(t.id)) || !onSession.includes(t.id))).map(option),
      };
    };
    supportCard = <SupportCard bookingId={s.id} past={past} action={setB2CSupport} noun="session" roles={Object.fromEntries(SUPPORT_ROLES.map((r) => [r, role(r)])) as Record<SupportRole, ReturnType<typeof role>>} />;
  }

  const { data: logs } = team ? await db().from("audit_log").select("id, action, details, created_at, app_users(full_name)").eq("details->>session", s.id).order("created_at") : { data: [] };
  const history = (logs ?? []) as unknown as Log[];

  return (
    <div className="space-y-5">
      {team ? (
        <Link href={`/calendar?m=${s.date.slice(0, 7)}`} className="text-sm text-blue hover:underline">← Calendar</Link>
      ) : (
        <Link href={`/me/calendar?m=${s.date.slice(0, 7)}`} className="text-sm text-blue hover:underline">← My calendar</Link>
      )}
      {mayRecord({ trainer_id: me.trainer_id, admin: me.role === "admin" }, s.trainer_id) && recordable(s.status) && <RecordSession kind="b2c" id={s.id} {...recordingWindow(s)} own={!!me.trainer_id && me.trainer_id === s.trainer_id} />}
      <B2CTicket
        s={s}
        trainerView={!team}
        rights={{ content: !b2cUploadProblem(me, s, "content", todayISO()), audio: !b2cUploadProblem(me, s, "audio", todayISO()), remove: deletesB2CFiles(me) }}
      />
      {editsLocation(me) && whereEditable(s, todayISO()) && <LocationCard id={s.id} location={s.location} meetingLink={s.meeting_link} action={setB2CLocation} many noun="session" />}
      {trainerCard}
      {supportCard}
      {team && history.length > 0 && (
        <section className="card">
          <h2 className="h2 mb-3">History</h2>
          <ol className="space-y-2 border-l-2 border-line pl-4">
            {history.map((l) => (
              <li key={l.id} className="text-sm">
                <span className="text-xs text-faint">{fmtDateTime(l.created_at)}</span> · <b>{l.app_users?.full_name ?? "System"}</b> — {logLine(l)}
                {typeof l.details?.comment === "string" && l.details.comment && <div className="text-xs text-muted">“{l.details.comment}”</div>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
