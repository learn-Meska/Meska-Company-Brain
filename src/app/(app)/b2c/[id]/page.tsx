import Link from "next/link";
import { notFound } from "next/navigation";
import { B2CTicket, B2C_TICKET_SELECT, type B2CTicketRow } from "@/components/b2c-ticket";
import { can, requireUser } from "@/lib/auth";
import { seesB2CTicket } from "@/lib/b2c-ticket";
import { isUuid } from "@/lib/format";
import { db } from "@/lib/supabase";

// A B2C session's ticket, opened from the calendar: the booking team sees every session, a trainer their own.
export default async function B2CSessionPage({ params }: PageProps<"/b2c/[id]">) {
  const me = await requireUser();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { data } = await db().from("b2c_sessions").select(B2C_TICKET_SELECT).eq("id", id).maybeSingle();
  const s = data as B2CTicketRow | null;
  if (!s || !seesB2CTicket(me, s.trainer_id)) notFound();
  const team = can(me, "te.dashboard");
  return (
    <div className="space-y-5">
      {team ? (
        <Link href={`/calendar?m=${s.date.slice(0, 7)}`} className="text-sm text-blue hover:underline">← Calendar</Link>
      ) : (
        <Link href={`/me/calendar?m=${s.date.slice(0, 7)}`} className="text-sm text-blue hover:underline">← My calendar</Link>
      )}
      <B2CTicket s={s} trainerView={!team} />
    </div>
  );
}
