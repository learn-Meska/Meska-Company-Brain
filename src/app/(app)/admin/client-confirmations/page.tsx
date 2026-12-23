import { ClientConfirmations, type ConfirmationRow } from "@/components/client-confirmations";
import { PageHeader } from "@/components/page-header";
import { REMIND_DAYS, SLA_DAYS, autoSendOn, blockers, daysSignature, isKind, sendBy, unanswered } from "@/lib/client-email";
import { clientTrainings, emailFor, requireClientEmailManager, stageOf } from "@/lib/client-emails";
import { nowTimeCairo, todayISO } from "@/lib/format";

// Client email managers only: each upcoming training's welcome email with the confirmed dates, and the reminder
// the day before it starts. ?open=<booking id>&kind= opens one (the links in the alert emails).
export default async function ClientConfirmationsPage({ searchParams }: { searchParams: Promise<{ open?: string; kind?: string }> }) {
  const me = await requireClientEmailManager();
  const { open, kind } = await searchParams;
  const today = todayISO();
  const now = nowTimeCairo();
  const rows: ConfirmationRow[] = (await clientTrainings(today)).map((t) => {
    const side = (k: "confirmation" | "reminder") => ({
      stage: stageOf(t, k, today),
      missing: blockers(k, t),
      mail: emailFor(t, k),
      autoOn: autoSendOn(k, t.days[0].date, today, now),
      sendOn: t[k]?.send_on ?? null,
      sentAt: t[k]?.sent_at ?? null,
      sentTo: t[k]?.sent_to ?? null,
      byHand: t[k]?.by_hand ?? false,
    });
    return {
      key: t.key,
      bookingId: t.bookingId,
      client: t.client,
      program: t.program,
      contactName: t.contactName,
      contactEmail: t.contactEmail,
      growthName: t.growth && t.growth.email.toLowerCase() !== me.email.toLowerCase() ? t.growth.name : null,
      dates: t.days.map((d) => d.date),
      openDays: t.days.filter((d) => d.status !== "confirmed").length,
      unanswered: unanswered(t.days),
      sendBy: sendBy(t.days[0].date),
      signature: daysSignature(t.days),
      confirmation: side("confirmation"),
      reminder: side("reminder"),
    };
  });
  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Clients"
        title="Client confirmations"
        lead={`Two emails per B2B training: a welcome with the confirmed dates, and a reminder the day before Day 1. You get each one to read first. Confirm it and the system sends it on its day, or send it now, even if the trainer hasn't confirmed yet. The dates should reach the client at least ${SLA_DAYS} days before Day 1; you're reminded daily from ${REMIND_DAYS} days before.`}
      />
      <ClientConfirmations rows={rows} open={isKind(kind) && rows.some((r) => r.bookingId === open) ? { bookingId: open!, kind } : null} />
    </div>
  );
}
