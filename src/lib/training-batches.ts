import { FOLLOW_FROM, type Batch } from "./finance-status";
import { db, fetchAll } from "./supabase";

// Every B2B training on the calendar with its days, to tell which rows of the finance sheet are one training.
// Without it the rows are still joined by the sheet's own dates.
export async function trainingBatches(): Promise<Batch[]> {
  const { data, error } = await fetchAll<{ batch_id: string; program_name: string; date: string }>((f, t) =>
    db().from("bookings").select("batch_id, program_name, date").not("status", "in", "(cancelled,rejected)").gte("date", `${FOLLOW_FROM}-01`).order("date").order("id").range(f, t));
  if (error) console.error("[training-batches]", error);
  const by = new Map<string, Batch>();
  for (const d of data) {
    const b = by.get(d.batch_id) ?? { name: d.program_name, dates: [] };
    if (!b.dates.includes(d.date)) b.dates.push(d.date);
    by.set(d.batch_id, b);
  }
  return [...by.values()];
}
