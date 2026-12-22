import Link from "next/link";

// On a trainer's calendars: "My trainings" (their own, which open) or "All trainings" (everyone's, to look at only)
export function TrainingsSwitch({ all, month }: { all: boolean; month: string }) {
  const cls = (on: boolean) => `${on ? "btn" : "btn-quiet"} btn-sm`;
  return (
    <div className="flex gap-2">
      <Link href={`/me/calendar?m=${month}`} aria-current={all ? undefined : "page"} className={cls(!all)}>My trainings</Link>
      <Link href={`/me/all-trainings?m=${month}`} aria-current={all ? "page" : undefined} className={cls(all)}>All trainings</Link>
    </div>
  );
}
