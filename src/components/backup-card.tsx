"use client";

import { useState } from "react";
import { setBackups } from "@/app/(app)/bookings/backup-actions";
import { Form, Submit } from "@/components/form";
import type { BackupCardDay } from "@/lib/backup";
import { byAvailableDays, byStanding, daysNote, standingNote } from "@/lib/standing";

type Trainer = { id: string; full_name: string };

// Training Excellence (te.assign): Backup 1 and Backup 2, for one day or every upcoming day of the training. Every active
// trainer is in the lists, whatever else they do then; the available ones come first.
export function BackupCard({ kind, dayId, days, trainers, upcoming }: { kind: "b2b" | "b2c"; dayId: string; days: BackupCardDay[]; trainers: Trainer[]; upcoming: string[] }) {
  const noun = kind === "b2b" ? "day" : "session";
  const whole = kind === "b2b" ? "training" : "cohort";
  const [scope, setScope] = useState<"day" | "all">("day");
  const [picked, setPicked] = useState(dayId);
  const day = days.find((d) => d.id === picked) ?? days[0];
  const coming = days.filter((d) => upcoming.includes(d.id));
  const all = scope === "all" && coming.length > 1;
  const same = coming.every((d) => d.current.join() === coming[0].current.join());
  const saved = all ? (same ? (coming[0]?.current ?? []) : []) : day.current;
  const [edit, setEdit] = useState<{ key: string; value: string[] } | null>(null);
  const key = `${all ? "all" : day.id}|${saved.join()}`;
  const value = edit?.key === key ? edit.value : [saved[0] ?? "", saved[1] ?? ""];
  const standings = coming.map((d) => d.standing);
  // on one day its own trainer can't be the backup; over several days they can be, on the days someone else delivers
  const list = trainers.filter((t) => all || t.id !== day.trainerId).sort(all ? byAvailableDays(standings) : byStanding(day.standing));
  const name = new Map(trainers.map((t) => [t.id, t.full_name]));
  const names = (ids: string[]) => ids.map((x) => name.get(x) ?? "—").join(", ") || "None";

  return (
    <section className="card" id="backup">
      <h2 className="h2 mb-1">Backup trainers</h2>
      <p className="mb-3 text-xs text-muted">Optional, up to two. Any active trainer, even one already on another training at this time. They&apos;re emailed, don&apos;t need to confirm, and their time isn&apos;t blocked.</p>
      {coming.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-ds-border p-1" role="group" aria-label="Set the backups for">
            {([["day", `One ${noun}`], ["all", `Every upcoming ${noun} of this ${whole} (${coming.length})`]] as const).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={scope === k} onClick={() => setScope(k)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${scope === k ? "bg-ds-primary text-white" : "text-ds-text hover:text-ds-heading"}`}>{label}</button>
            ))}
          </div>
          {!all && (
            <select aria-label={`Which ${noun}`} className="input w-full sm:w-auto" value={day.id} onChange={(e) => setPicked(e.target.value)}>
              {days.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          )}
        </div>
      )}
      <Form action={setBackups}>
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={all ? coming[0].id : day.id} />
        <input type="hidden" name="scope" value={all ? "all" : "day"} />
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i}>
              <label className="label" htmlFor={`backup${i + 1}`}>Backup {i + 1}</label>
              <select id={`backup${i + 1}`} name={`backup${i + 1}`} className="input w-full" value={value[i]} onChange={(e) => setEdit({ key, value: value.map((v, j) => (j === i ? e.target.value : v)) })}>
                <option value="">No backup</option>
                {list.filter((t) => t.id !== value[1 - i]).map((t) => (
                  <option key={t.id} value={t.id}>{t.full_name} — {all ? daysNote(standings, t.id) : standingNote(day.standing, t.id)}</option>
                ))}
                {/* a saved backup whose profile is no longer active */}
                {value[i] && !list.some((t) => t.id === value[i]) && <option value={value[i]}>{name.get(value[i]) ?? "Inactive trainer"}</option>}
              </select>
            </div>
          ))}
        </div>
        {all && <p className="mt-2 text-xs text-muted">{same ? "" : `The ${noun}s have different backups now. `}Saving replaces the backups on all {coming.length} upcoming {noun}s.</p>}
        <div className="mt-3"><Submit>{all ? `Save for ${coming.length} ${noun}s` : "Save backups"}</Submit></div>
      </Form>
      {days.length > 1 && days.some((d) => d.current.length > 0) && (
        <ul className="mt-4 divide-y divide-line border-t border-line text-sm">
          {days.map((d) => (
            <li key={d.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span className="text-muted">{d.label}</span><span className="font-medium">{names(d.current)}</span></li>
          ))}
        </ul>
      )}
    </section>
  );
}
