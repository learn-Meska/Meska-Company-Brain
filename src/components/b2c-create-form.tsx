"use client";

import { useState } from "react";
import { createB2CCohort } from "@/app/(app)/admin/b2c/actions";
import { Form, Submit } from "@/components/form";

type Row = { session: string; date: string; start_time: string; end_time: string; trainer: string };

const MIN = 2;
const MAX = 60;
const blank = (n: number, start = "", end = ""): Row => ({ session: `Session ${n}`, date: "", start_time: start, end_time: end, trainer: "" });
const addDays = (iso: string, d: number) => {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
};

// Create a whole B2C cohort by hand (instead of uploading the sheet): the course, cohort, format and place once,
// then each session's title, date, time and trainer. A cohort always has several sessions; they get day numbers
// in date order, starting after the cohort's last day when adding to an existing cohort.
export function B2CCreateForm({ trainers, cohorts }: { trainers: { id: string; full_name: string }[]; cohorts: { program: string; cohort: string; lastDay: number }[] }) {
  const [format, setFormat] = useState<"online" | "offline">("online");
  const [program, setProgram] = useState("");
  const [cohort, setCohort] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: 4 }, (_, i) => blank(i + 1)));
  const [formKey, setFormKey] = useState(0);
  const known = cohorts.find((c) => c.program.toLowerCase() === program.trim().toLowerCase() && c.cohort.toLowerCase() === cohort.trim().toLowerCase());
  const programs = [...new Set(cohorts.map((c) => c.program))];

  const setCount = (n: number) => {
    const count = Math.max(MIN, Math.min(MAX, Number.isFinite(n) ? Math.round(n) : MIN));
    setRows((r) => (count <= r.length ? r.slice(0, count) : [...r, ...Array.from({ length: count - r.length }, (_, i) => blank(r.length + i + 1, start, end))]));
  };
  const edit = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const timeToAll = () => setRows((r) => r.map((x) => ({ ...x, start_time: start || x.start_time, end_time: end || x.end_time })));
  const weekly = (every: number) => rows[0].date && setRows((r) => r.map((x, k) => ({ ...x, date: addDays(r[0].date, k * every) })));
  const trainerToAll = () => setRows((r) => r.map((x) => ({ ...x, trainer: r[0].trainer })));

  async function submit(fd: FormData) {
    const r = await createB2CCohort(fd);
    if (!r.error) {
      setProgram("");
      setCohort("");
      setRows(Array.from({ length: 4 }, (_, i) => blank(i + 1)));
      setFormKey((k) => k + 1);
    }
    return r;
  }

  return (
    <Form action={submit} className="space-y-5">
      <input type="hidden" name="sessions" value={JSON.stringify(rows)} />
      <div key={formKey} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label className="label">Course name</label>
          <input name="program" list="b2c-programs" required maxLength={200} className="input" placeholder="e.g. AI Copilot Diploma" value={program} onChange={(e) => setProgram(e.target.value)} />
          <datalist id="b2c-programs">{programs.map((p) => <option key={p} value={p} />)}</datalist>
        </div>
        <div>
          <label className="label">Cohort</label>
          <input name="cohort" list="b2c-cohorts" required maxLength={200} className="input" placeholder="e.g. W17" value={cohort} onChange={(e) => setCohort(e.target.value)} />
          <datalist id="b2c-cohorts">{cohorts.filter((c) => !program || c.program.toLowerCase() === program.trim().toLowerCase()).map((c) => <option key={c.program + c.cohort} value={c.cohort} />)}</datalist>
        </div>
        <div>
          <label className="label">Number of sessions</label>
          <input type="number" min={MIN} max={MAX} required className="input" value={rows.length} onChange={(e) => setCount(Number(e.target.value))} />
          <p className="mt-1 text-xs text-muted">At least {MIN}. One row per session below.</p>
        </div>
        <div>
          <label className="label">Format</label>
          <select name="format" className="input" value={format} onChange={(e) => setFormat(e.target.value as "online" | "offline")}>
            <option value="online">Online</option>
            <option value="offline">Offline</option>
          </select>
        </div>
        {format === "online" ? (
          <div className="sm:col-span-2">
            <label className="label">Zoom link <span className="font-normal text-muted">(optional, can be added later)</span></label>
            <input name="meeting_link" type="url" maxLength={500} className="input" placeholder="https://zoom.us/j/…" />
          </div>
        ) : (
          <div className="sm:col-span-2">
            <label className="label">Location</label>
            <input name="location" required maxLength={200} className="input" placeholder="e.g. Meska office, New Cairo" />
          </div>
        )}
        <div>
          <label className="label">First day #</label>
          <input key={known?.lastDay ?? 0} name="first_day" type="number" min={1} max={100} required className="input" defaultValue={(known?.lastDay ?? 0) + 1} />
          <p className="mt-1 text-xs text-muted">{known ? `This cohort has days up to ${known.lastDay}.` : "A new cohort starts at 1."}</p>
        </div>
      </div>

      <div className="rounded-xl border border-ds-border">
        <div className="flex flex-wrap items-end gap-3 border-b border-ds-border bg-ds-subtle/60 px-4 py-3">
          <p className="mr-auto text-sm font-semibold text-ds-heading">Sessions</p>
          <div>
            <label className="label">Usual start</label>
            <input type="time" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div>
            <label className="label">Usual end</label>
            <input type="time" className="input" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
          <button type="button" className="btn-quiet btn-sm" onClick={timeToAll} disabled={!start && !end}>Use this time for all</button>
          <button type="button" className="btn-quiet btn-sm" onClick={() => weekly(7)} disabled={!rows[0].date} title="Session 1's date, then one week apart">Weekly dates from Session 1</button>
          <button type="button" className="btn-quiet btn-sm" onClick={trainerToAll} disabled={!rows[0].trainer}>Session 1&apos;s trainer for all</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-muted">
                <th className="px-4 py-2 font-semibold">#</th>
                <th className="px-2 py-2 font-semibold">Session title</th>
                <th className="px-2 py-2 font-semibold">Date</th>
                <th className="px-2 py-2 font-semibold">Start</th>
                <th className="px-2 py-2 font-semibold">End</th>
                <th className="px-2 py-2 pr-4 font-semibold">Trainer</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-ds-border">
                  <td className="px-4 py-2 text-muted">{i + 1}</td>
                  <td className="px-2 py-2"><input aria-label={`Session ${i + 1} title`} required maxLength={200} className="input" value={r.session} onChange={(e) => edit(i, { session: e.target.value })} /></td>
                  <td className="px-2 py-2"><input aria-label={`Session ${i + 1} date`} type="date" required className="input" value={r.date} onChange={(e) => edit(i, { date: e.target.value })} /></td>
                  <td className="px-2 py-2"><input aria-label={`Session ${i + 1} start`} type="time" required className="input" value={r.start_time} onChange={(e) => edit(i, { start_time: e.target.value })} /></td>
                  <td className="px-2 py-2"><input aria-label={`Session ${i + 1} end`} type="time" required className="input" value={r.end_time} onChange={(e) => edit(i, { end_time: e.target.value })} /></td>
                  <td className="px-2 py-2 pr-4">
                    <select aria-label={`Session ${i + 1} trainer`} className="input" value={r.trainer} onChange={(e) => edit(i, { trainer: e.target.value })}>
                      <option value="">Needs a trainer</option>
                      {trainers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex justify-end">
        <Submit pending="Creating…">Create cohort ({rows.length} sessions)</Submit>
      </div>
    </Form>
  );
}
