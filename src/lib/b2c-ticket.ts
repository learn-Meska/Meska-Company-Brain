import { hasAccess } from "./team-access";

type Viewer = Parameters<typeof hasAccess>[0] & { trainer_id: string | null };

// Where a B2C session's card on the calendar opens: its ticket (/b2c/[id]) for the booking team and for the
// session's own trainer; nobody else (Growth and Content only look at the calendar).
export const b2cHref = (u: Viewer, s: { id: string; trainer_id: string | null }) =>
  hasAccess(u, "te.dashboard") || (!!u.trainer_id && u.trainer_id === s.trainer_id) ? `/b2c/${s.id}` : null;
// Who may open the ticket: the same people; the trainer gets the trainer's view.
export const seesB2CTicket = (u: Viewer, trainerId: string | null) => b2cHref(u, { id: "", trainer_id: trainerId }) !== null;
