import Link from "next/link";
import { notFound } from "next/navigation";
import { Form, Submit } from "@/components/form";
import { RecordSession } from "@/components/record-session";
import { recordable, recordingWindow } from "@/lib/recording";
import { Ticket } from "@/components/ticket";
import { DealCard } from "@/components/deal-card";
import { can, canBook, requireRole } from "@/lib/auth";
import { SupportCard } from "@/components/support-card";
import { helpers, SUPPORT, type SupportRole } from "@/lib/phase";
import { trainerStatusesFor } from "@/lib/availability";
import { supportIsPast, supportNames, supportOf } from "@/lib/support";
import { AssignPanel } from "@/components/assign-panel";
import { db } from "@/lib/supabase";
import { ACTIVE_STATUSES, fmtDate, fmtDateTime, hoursOverlap, todayISO } from "@/lib/format";
import { BOOKING_SELECT, type BookingRow } from "@/lib/notify";
import { getSetting } from "@/lib/scoring";
import { cancelBooking, updateContact } from "../actions";
import { EditTrainingForm } from "@/components/edit-training-form";
import { DayPicker } from "@/components/day-picker";
import { ReopenTraining } from "@/components/reopen-training";
import { canReopen } from "@/lib/delivery";
import { editsGrowthTraining, seesDealOf } from "@/lib/team-people";
import { TeamFeedbackCard } from "@/components/team-feedback";
import { CertificatesCard } from "@/components/certificates";
import { managesCertificates } from "@/lib/certificates";
import { LocationCard } from "@/components/location-card";
import { editsLocation, whereEditable } from "@/lib/location-edit";
import { setTrainingLocation } from "../location-actions";
import { seesTeamFeedback } from "@/lib/team-feedback";
import { ChangeRequestBanner, ChangeRequestSection } from "@/components/change-requests";
import { trainingChangeRequests } from "@/lib/change-requests";

const fmtDateShort = (d: string) => fmtDate(d, { weekday: "short", day: "numeric", month: "short" });

type Log = { id: string; action: string; details: Record<string, unknown> | null; created_at: string; app_users: { full_name: string } | null };

export default async function BookingPage({ params, searchParams }: PageProps<"/bookings/[id]">) {
  const me = await requireRole("admin", "approver", "growth", "operations");
  const { id } = await params;
  const { new: isNew } = await searchParams;
  const { data } = await db().from("bookings").select(BOOKING_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const b = data as BookingRow;
  // A Growth member only opens their own requests, a team leader also their members'; admins open any.
  if (!(await seesDealOf(me, b.created_by))) notFound();
  const group = b.deal_id ? db().from("bookings").select("id, day_number, date, status").eq("deal_id", b.deal_id) : b.batch_id ? db().from("bookings").select("id, day_number, date, status").eq("batch_id", b.batch_id) : null;
  const [{ data: logs }, rule, changes, { data: siblings }] = await Promise.all([
    db().from("audit_log").select("*, app_users(full_name)").eq("booking_id", id).order("created_at"),
    getSetting("cancellation", { notice_hours: 48, min_reason_chars: 150 }),
    trainingChangeRequests(b),
    group ? group.order("date") : Promise.resolve({ data: [] }),
  ]);
  const days = ((siblings ?? []) as { id: string; day_number: number; date: string; status: string }[]).filter((d) => d.status !== "cancelled");
  const viewer = { role: me.role, canAssign: can(me, "te.assign"), canEdit: can(me, "te.edit"), canCancel: can(me, "te.cancel") };
  const ownRequest = can(me, "growth.new_deal") && b.created_by === me.id;
  const editsAny = await editsGrowthTraining(me, b);
  const canChange = ACTIVE_STATUSES.includes(b.status) && (can(me, "te.edit") || editsAny || (ownRequest && ["needs_trainer", "awaiting_trainer"].includes(b.status)));
  // Growth keeps the Edit training box on a day it can't edit (e.g. confirmed) when the training has other days,
  // so the "Day to edit" dropdown can take it to one it can.
  const showEdit = canChange || (ownRequest && days.length > 1);
  const canCancel = ACTIVE_STATUSES.includes(b.status) && (can(me, "te.cancel") || (ownRequest && ["needs_trainer", "awaiting_trainer"].includes(b.status)));
  const { requested } = await searchParams;
  // Days with a trainer (a day still waiting for one picks them in the assign panel).
  // Past days too, so who co-facilitated or shadowed can be put on record afterwards (nobody is emailed then).
  const canPickSupport = can(me, "te.assign") && ["awaiting_trainer", "confirmed"].includes(b.status);
  const [statuses, people] = canPickSupport
    ? await Promise.all([trainerStatusesFor([{ id: b.id, date: b.date, start: b.start_time.slice(0, 5), end: b.end_time.slice(0, 5) }]), supportNames([b])])
    : [null, new Map<string, string>()];
  const onDay = [b.trainer_id, ...helpers(b)];
  // Where someone already is at this time, so they can still be added with a note.
  const busy = new Map<string, string>();
  if (canPickSupport) {
    const { data: locks } = await db().from("booking_locks").select("trainer_id, booking_id, bookings(program_name, day_number, start_time, end_time)").eq("date", b.date).in("slot", b.slots).neq("booking_id", b.id);
    for (const l of (locks ?? []) as unknown as { trainer_id: string; bookings: { program_name: string; day_number: number; start_time: string; end_time: string } | null }[])
      if (l.bookings && hoursOverlap(b.start_time, b.end_time, l.bookings)) busy.set(l.trainer_id, `${l.bookings.program_name} — Day ${l.bookings.day_number}`);
  }
  const supportRole = (role: SupportRole) => {
    const ids = supportOf(b, role);
    return {
      current: ids.map((id) => ({ id, name: people.get(id) ?? SUPPORT[role].label })),
      // a shadower can't be added twice; the co-facilitator's own name stays in their dropdown
      options: (statuses?.trainers ?? [])
        .filter((t) => t.canSupport[role] && ((!SUPPORT[role].many && ids.includes(t.id)) || !onDay.includes(t.id)))
        .map((t) => {
          const st = statuses!.days[0].status[t.id];
          return { id: t.id, full_name: t.full_name, note: st === "booked" ? `also on ${busy.get(t.id) ?? "another training"} at this time` : st === "free" ? "available" : "availability not added" };
        }),
    };
  };
  // In the Edit training box when it's shown and editable; on its own otherwise.
  const supportInEdit = canPickSupport && showEdit && canChange;
  const support = (embedded: boolean) => <SupportCard bookingId={b.id} past={supportIsPast(b)} embedded={embedded} roles={{ cofacilitator: supportRole("cofacilitator"), shadower: supportRole("shadower") }} />;
  const showReason = me.role === "admin";
  return (
    <div className="space-y-5">
      {can(me, "te.dashboard") ? <Link href={`/dashboard/${b.id}`} className="text-sm text-blue hover:underline">← Dashboard</Link> : <Link href="/bookings" className="text-sm text-blue hover:underline">← Bookings</Link>}
      {requested && <p className="rounded-xl bg-good-bg px-4 py-3 text-sm text-good">{b.trainer_id ? "Request sent. The trainer was emailed to confirm and Training Excellence was notified." : "Request sent. Training Excellence was notified and will assign the trainer. You'll be told when they do."}</p>}
      {me.role === "admin" && recordable(b.status) && <RecordSession kind="b2b" id={b.id} {...recordingWindow(b)} own={!!me.trainer_id && me.trainer_id === b.trainer_id} />}
      <ChangeRequestBanner bookingId={b.id} data={changes} viewer={viewer} />
      {b.status === "needs_trainer" && canBook(me) && (
        <section className="card border-2 border-[#F4A9C4]">
          <div className="eyebrow">Needs a trainer</div>
          <h2 className="h2 mb-3">Assign a trainer</h2>
          {b.trainer_comment && <p className="mb-3 rounded-xl bg-warn-bg px-3 py-2 text-sm text-warn">{b.trainer_comment}</p>}
          <AssignPanel bookingId={b.id} samePref={b.same_trainer_pref} />
        </section>
      )}
      {isNew && <p className="rounded-xl bg-good-bg px-4 py-3 text-sm text-good">Booked. The trainer was emailed and asked to confirm; you&apos;ll be notified when they respond.</p>}
      <Ticket b={b} canUpload={me.role === "admin" && b.status !== "cancelled"} canUploadAudio={can(me, "te.audio")} />
      {me.role === "admin" && me.real_role === "admin" && canReopen(b) && <ReopenTraining id={b.id} days={[{ id: b.id, label: `Day ${b.day_number} · ${fmtDateShort(b.date)}` }]} />}
      {b.deal_id && <DealCard dealId={b.deal_id} bookingId={b.id} showValue={can(me, "te.deal_value") || can(me, "growth.deal_value")} canEditParticipants={can(me, "te.edit") || can(me, "growth.new_deal")} />}

      {canPickSupport && !supportInEdit && support(false)}

      <ChangeRequestSection bookingId={b.id} data={changes} viewer={viewer} canChangeItself={canChange || canCancel} />

      {seesTeamFeedback(me.role) && b.status !== "cancelled" && <TeamFeedbackCard booking={b} me={me} />}

      {editsLocation(me) && whereEditable(b, todayISO()) && (
        <LocationCard id={b.id} location={b.location} meetingLink={b.meeting_link ?? null} action={setTrainingLocation} many={days.length > 1} noun="day" />
      )}

      {b.status !== "cancelled" && (await managesCertificates(me)) && <CertificatesCard booking={b} />}

      {ACTIVE_STATUSES.includes(b.status) && (can(me, "te.edit") || ownRequest) && (
        <section className="card">
          <h2 className="h2 mb-1">Client point of contact</h2>
          <p className="mb-3 text-xs text-muted">{b.batch_id ? "Saved for every day of this request. " : ""}Only the Meska team sees it; trainers don&apos;t.</p>
          <Form action={updateContact} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
            <input type="hidden" name="id" value={b.id} />
            <div><label className="label">Name</label><input name="contact_name" defaultValue={b.contact_name ?? ""} className="input" required /></div>
            <div><label className="label">Email</label><input name="contact_email" type="email" defaultValue={b.contact_email ?? ""} className="input" required /></div>
            <div><label className="label">Mobile</label><input name="contact_mobile" type="tel" defaultValue={b.contact_mobile ?? ""} className="input" required /></div>
            <Submit className="btn-ghost">Save contact</Submit>
          </Form>
        </section>
      )}

      {(showEdit || canCancel) && (
        <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
          {showEdit && (
          <section className="card" id="edit">
            <h2 className="h2 mb-1">Edit training</h2>
            {days.length > 1 && (
              <DayPicker
                current={b.id}
                days={days.map((d) => {
                  const locked = !can(me, "te.edit") && !editsAny && !["needs_trainer", "awaiting_trainer"].includes(d.status);
                  return { id: d.id, label: `Day ${d.day_number} · ${fmtDateShort(d.date)}${locked ? " · confirmed by the trainer" : ""}` };
                })}
              />
            )}
            {!canChange ? (
              <p className="rounded-xl bg-surface2 px-3 py-2 text-sm text-ds-text">
                {b.status === "confirmed"
                  ? <>The trainer confirmed this day, so it can&apos;t be edited here. To change its date or time, use <b>Request a change</b> above and Training Excellence will handle it.</>
                  : "This day can't be edited any more."}
              </p>
            ) : (
            <>
            <p className="mb-3 text-xs text-muted">
              {can(me, "te.edit")
                ? "Change the date or time and pick from the trainers free then. A new trainer, or a new date for a confirmed trainer, is asked to confirm, and everyone on the training is notified of what changed."
                : "Change the date, time or location. You'll see whether the trainer can still make it; everyone on the training is notified of what changed. Training Excellence assigns the trainer."}
            </p>
            <EditTrainingForm
              key={b.id}
              b={{ id: b.id, program_name: b.program_name, day_number: b.day_number, date: b.date, start: b.start_time.slice(0, 5), end: b.end_time.slice(0, 5), location: b.location ?? "", content: b.content, isDeal: !!b.deal_id }}
              current={b.trainer_id && b.trainers ? { id: b.trainer_id, name: b.trainers.full_name } : null}
              pickTrainer={can(me, "te.edit")}
              canViewProfiles={can(me, "te.trainers") || can(me, "te.find") || can(me, "te.assign")}
            />
            {supportInEdit && support(true)}
            </>
            )}
          </section>
          )}
          {canCancel && (
          <section className="card">
            <h2 className="h2 mb-1 text-bad">Cancel training</h2>
            <p className="mb-3 text-xs text-muted">
              The trainer is told it&apos;s cancelled. The reason goes only to the admin log. Within {rule.notice_hours} hours of the start, a detailed reason of at least {rule.min_reason_chars} characters is required.
            </p>
            <Form action={cancelBooking} className="space-y-2">
              <input type="hidden" name="id" value={b.id} />
              <textarea name="reason" rows={5} required className="input" placeholder="Why is this training being cancelled?" />
              <Submit className="btn-danger" pending="Cancelling…">Cancel this training</Submit>
            </Form>
          </section>
          )}
        </div>
      )}

      <section className="card">
        <h2 className="h2 mb-3">History</h2>
        <ol className="space-y-2 border-l-2 border-line pl-4">
          {((logs ?? []) as Log[]).map((l) => (
            <li key={l.id} className="text-sm">
              <span className="text-xs text-faint">{fmtDateTime(l.created_at)}</span> · <b>{l.app_users?.full_name ?? "System"}</b> — {l.action.replace("booking_", "").replace(/_/g, " ")}
              {typeof l.details?.comment === "string" && l.details.comment && <div className="text-xs text-muted">“{l.details.comment}”</div>}
              {Array.isArray(l.details?.changes) && (l.details.changes as { field: string; from: string; to: string }[]).map((c) => (
                <div key={c.field} className="text-xs text-muted">{c.field}: <s>{c.from}</s> → <b className="text-ink">{c.to}</b></div>
              ))}
              {showReason && typeof l.details?.reason === "string" && <div className="whitespace-pre-wrap text-xs text-muted">Reason: {l.details.reason}</div>}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
