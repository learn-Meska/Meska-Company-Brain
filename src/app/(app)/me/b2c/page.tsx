import Link from "next/link";
import { B2CRespond } from "@/components/b2c-respond";
import { requireTrainer } from "@/lib/auth";
import { B2C_SESSION_SELECT, b2cWhen, b2cWhere, type B2CSessionRow } from "@/lib/b2c-confirm";
import { todayISO } from "@/lib/format";
import { db } from "@/lib/supabase";

// The trainer's B2C sessions: the ones to confirm first, then what's coming up.
export default async function MyB2CPage() {
  const me = await requireTrainer();
  const { data } = await db().from("b2c_sessions").select(B2C_SESSION_SELECT).eq("trainer_id", me.trainer_id).in("status", ["awaiting_trainer", "confirmed"]).gte("date", todayISO()).order("date").order("start_time");
  const rows = (data ?? []) as B2CSessionRow[];
  const waiting = rows.filter((s) => s.status === "awaiting_trainer");
  const confirmed = rows.filter((s) => s.status === "confirmed");
  const card = (s: B2CSessionRow) => (
    <li key={s.id} className="ds-card flex flex-wrap items-center justify-between gap-4 p-4">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-ds-heading">
          {s.program} {s.cohort} — {s.session}
        </div>
        <div className="text-xs text-ds-text">
          {b2cWhen(s)} · {b2cWhere(s)}
        </div>
      </div>
      {s.status === "awaiting_trainer" ? <B2CRespond ids={[s.id]} /> : <span className="badge bg-good-bg text-good">Confirmed</span>}
    </li>
  );
  return (
    <div className="space-y-5">
      <Link href="/me" className="text-sm text-blue hover:underline">
        ← My profile
      </Link>
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-ds-heading">B2C sessions to confirm</h1>
            <p className="text-sm text-ds-text">Confirm each session you were assigned, or tell us if you can&apos;t take one.</p>
          </div>
          {waiting.length > 1 && <B2CRespond ids={waiting.map((s) => s.id)} all />}
        </div>
        {waiting.length ? <ul className="space-y-2">{waiting.map(card)}</ul> : <p className="ds-card p-4 text-sm text-ds-text">Nothing to confirm. You&apos;re all set.</p>}
      </section>
      {confirmed.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-ds-heading">Your upcoming B2C sessions</h2>
          <ul className="space-y-2">{confirmed.map(card)}</ul>
        </section>
      )}
    </div>
  );
}
