-- A trainer may take two trainings in the same slot on one day as long as the hours don't overlap
-- (10:00–15:00 and 16:00–18:00 are fine; 10:00–15:00 and 14:00–17:00 are refused with slot_already_booked).
-- booking_locks keeps one row per booking, person and slot (for the calendars and marked availability), but no
-- longer refuses a second booking in the same slot; bookings_sync_locks() checks the hours instead.

-- The primary key must never hold both booking_id and trainer_id: PostgREST would then read booking_locks as a
-- join table between bookings and trainers, and every bookings → trainers(...) embed would fail as ambiguous.
-- So: a surrogate id, and a unique index for one row per booking, person and slot.
alter table public.booking_locks drop constraint booking_locks_pkey;
alter table public.booking_locks add column if not exists id bigint generated always as identity;
alter table public.booking_locks add constraint booking_locks_pkey primary key (id);
create unique index if not exists booking_locks_one_per_booking on public.booking_locks (booking_id, trainer_id, slot);
create index if not exists booking_locks_trainer_date on public.booking_locks (trainer_id, date);

create or replace function public.bookings_sync_locks()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare s slot_kind; who uuid;
begin
  delete from booking_locks where booking_id = new.id;
  if new.status in ('pending_approval','awaiting_trainer','confirmed') then
    if new.trainer_id is not null then
      -- one check at a time per trainer and day, so two bookings saved together can't both pass
      perform pg_advisory_xact_lock(hashtext(new.trainer_id::text || new.date::text));
      if exists (
        select 1 from bookings o
        where o.id <> new.id and o.date = new.date
          and o.status in ('pending_approval','awaiting_trainer','confirmed')
          and (o.trainer_id = new.trainer_id or o.cofacilitator_id = new.trainer_id or new.trainer_id = any(o.shadower_ids))
          and o.start_time < new.end_time and new.start_time < o.end_time
      ) then
        raise exception 'slot_already_booked';
      end if;
    end if;
    foreach s in array new.slots loop
      if new.trainer_id is not null then
        insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.trainer_id, new.date, s) on conflict do nothing;
      end if;
      if new.cofacilitator_id is not null then
        insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.cofacilitator_id, new.date, s) on conflict do nothing;
      end if;
      foreach who in array coalesce(new.shadower_ids, '{}') loop
        insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, who, new.date, s) on conflict do nothing;
      end loop;
    end loop;
  end if;
  return new;
end $function$;

notify pgrst, 'reload schema';
