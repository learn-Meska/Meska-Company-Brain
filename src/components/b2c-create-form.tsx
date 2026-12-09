"use client";

import { useState } from "react";
import { createB2CSession } from "@/app/(app)/admin/b2c/actions";
import { Form, Submit } from "@/components/form";

// Create one B2C session by hand (instead of uploading the sheet). An online session gets a Zoom link,
// an offline one its location. The day number is suggested from the cohort's last day.
export function B2CCreateForm({ trainers, cohorts }: { trainers: { id: string; full_name: string }[]; cohorts: { program: string; cohort: string; lastDay: number }[] }) {
  const [format, setFormat] = useState<"online" | "offline">("online");
  const [program, setProgram] = useState("");
  const [cohort, setCohort] = useState("");
  const known = cohorts.find((c) => c.program.toLowerCase() === program.trim().toLowerCase() && c.cohort.toLowerCase() === cohort.trim().toLowerCase());
  const programs = [...new Set(cohorts.map((c) => c.program))];
  return (
    <Form action={createB2CSession} reset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
        <label className="label">Day #</label>
        <input key={known?.lastDay ?? 0} name="day_number" type="number" min={1} max={100} required className="input" defaultValue={(known?.lastDay ?? 0) + 1} />
        <p className="mt-1 text-xs text-muted">{known ? `This cohort has days up to ${known.lastDay}.` : "A new cohort starts at 1."}</p>
      </div>
      <div className="sm:col-span-2">
        <label className="label">Session</label>
        <input name="session" required maxLength={200} className="input" placeholder="e.g. Session 1, Onboarding, Q&A 1" />
      </div>
      <div>
        <label className="label">Date</label>
        <input name="date" type="date" required className="input" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label">Start</label>
          <input name="start_time" type="time" required className="input" />
        </div>
        <div>
          <label className="label">End</label>
          <input name="end_time" type="time" required className="input" />
        </div>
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
        <label className="label">Trainer <span className="font-normal text-muted">(optional)</span></label>
        <select name="trainer" defaultValue="" className="input">
          <option value="">Needs a trainer</option>
          {trainers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
        </select>
      </div>
      <div className="flex items-end justify-end sm:col-span-2 lg:col-span-4">
        <Submit pending="Creating…">Create session</Submit>
      </div>
    </Form>
  );
}
