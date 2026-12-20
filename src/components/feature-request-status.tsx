import { STATUSES, type Status } from "@/lib/feature-request";

const STYLE: Record<Status, string> = {
  new: "bg-[#FDE2EC] text-[#B4235A]",
  planned: "bg-[#E2EBFE] text-royal",
  in_progress: "bg-warn-bg text-warn",
  done: "bg-good-bg text-good",
  declined: "bg-bad-bg text-bad",
  merged: "bg-surface2 text-muted",
};

export const FeatureStatus = ({ status }: { status: Status }) => <span className={`badge whitespace-nowrap ${STYLE[status]}`}>{STATUSES[status]}</span>;
