import { getSetting } from "./scoring";

// Collections is Amr's alone for now, not every company admin's. settings.collections_viewers ({ emails }) opens it to others.
export const COLLECTIONS_VIEWERS = { emails: ["amrkhattab@meska.ai"] };

// In the Admin view only, so previewing another role hides it as it does the other admin pages
export async function seesCollections(u: { role: string; email: string }) {
  if (u.role !== "admin") return false;
  const { emails } = await getSetting("collections_viewers", COLLECTIONS_VIEWERS);
  return Array.isArray(emails) && emails.includes(u.email.toLowerCase());
}
