import type { Group } from "@/lib/feedback-report";
import { fmtNps } from "@/lib/survey";

const PROMOTER = "#2457d6";
const PASSIVE = "#98a2b3";
const DETRACTOR = "#dc2626";
const bucket = (n: number) => (n >= 9 ? PROMOTER : n >= 7 ? PASSIVE : DETRACTOR);
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

// Promoters, passives and detractors as one bar, with its legend.
export function NpsSplit({ promoters, passives, detractors }: { promoters: number; passives: number; detractors: number }) {
  const total = promoters + passives + detractors;
  const parts = [
    { label: "Promoters (9–10)", n: promoters, color: PROMOTER },
    { label: "Passives (7–8)", n: passives, color: PASSIVE },
    { label: "Detractors (0–6)", n: detractors, color: DETRACTOR },
  ];
  return (
    <div>
      <div className="flex h-5 gap-0.5">
        {parts.filter((p) => p.n).map((p) => <div key={p.label} title={`${p.label}: ${people(p.n)}`} className="rounded" style={{ width: `${(p.n / total) * 100}%`, background: p.color }} />)}
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-3">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2 text-sm text-ds-text">
            <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: p.color }} />
            <span>{p.label}: <b className="text-ds-heading tabular-nums">{p.n}</b>{total ? ` (${Math.round((p.n / total) * 100)}%)` : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// How many people gave each recommend score, 0 to 10.
export function ScoreColumns({ counts }: { counts: number[] }) {
  const top = Math.max(1, ...counts);
  return (
    <div className="flex items-end gap-1" role="img" aria-label={`Scores: ${counts.map((n, i) => `${i}: ${n}`).join(", ")}`}>
      {counts.map((n, i) => (
        <div key={i} className="flex flex-1 flex-col items-center" title={`Score ${i}: ${people(n)}`}>
          <div className="flex h-32 w-full flex-col items-center justify-end border-b border-ds-border">
            {n > 0 && <span className="text-[11px] tabular-nums text-ds-text">{n}</span>}
            <div className="w-full max-w-6 rounded-t" style={{ height: `${(n / top) * 100}px`, background: bucket(i) }} />
          </div>
          <span className="mt-1 text-[11px] tabular-nums text-ds-text">{i}</span>
        </div>
      ))}
    </div>
  );
}

// One row per trainer, month…: NPS drawn left (negative) or right (positive) of zero, with the numbers beside it.
export function NpsBars({ groups, head }: { groups: Group[]; head: string }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-[11px] text-ds-text">
          <th className="pb-2 font-medium">{head}</th>
          <th className="hidden pb-2 font-medium sm:table-cell" aria-hidden />
          <th className="pb-2 pl-3 text-right font-medium">NPS</th>
          <th className="pb-2 pl-3 text-right font-medium">Responses</th>
          <th className="pb-2 pl-3 text-right font-medium">Sessions</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => (
          <tr key={g.key} className="border-t border-ds-border" title={`${g.label}: NPS ${fmtNps(g.nps)}, ${people(g.responses)}`}>
            <td className="py-2 pr-3 text-ds-heading">{g.label}</td>
            <td className="hidden w-2/5 py-2 sm:table-cell">
              <div className="relative h-3">
                <div className="absolute inset-y-[-3px] left-1/2 w-px bg-ds-border" />
                {g.nps != null && g.nps !== 0 && (
                  <div
                    className={`absolute inset-y-0 ${g.nps > 0 ? "left-1/2 rounded-r" : "right-1/2 rounded-l"}`}
                    style={{ width: `${Math.abs(g.nps) / 2}%`, background: g.nps > 0 ? PROMOTER : DETRACTOR }}
                  />
                )}
              </div>
            </td>
            <td className="py-2 pl-3 text-right font-semibold tabular-nums text-ds-heading">{fmtNps(g.nps)}</td>
            <td className="py-2 pl-3 text-right tabular-nums text-ds-text">{g.responses}</td>
            <td className="py-2 pl-3 text-right tabular-nums text-ds-text">{g.sessions}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
