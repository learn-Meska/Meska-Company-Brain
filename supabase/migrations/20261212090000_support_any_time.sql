-- Training Excellence may add any trainer as co-facilitator or shadower, even one already on another training at
-- the same time. The trainer of the day still needs a free slot; a co-facilitator or shadower who already holds
-- the slot elsewhere just gets no second lock (booking_locks keeps one row per person, date and slot).
create or replace function public.bookings_sync_locks()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare s slot_kind; who uuid;
begin
  delete from booking_locks where booking_id = new.id;
  if new.status in ('pending_approval','awaiting_trainer','confirmed') then
    foreach s in array new.slots loop
      begin
        insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.trainer_id, new.date, s);
      exception when unique_violation then
        raise exception 'slot_already_booked';
      end;
      if new.cofacilitator_id is not null then
        insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.cofacilitator_id, new.date, s) on conflict do nothing;
      end if;
      foreach who in array new.shadower_ids loop
        insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, who, new.date, s) on conflict do nothing;
      end loop;
    end loop;
  end if;
  return new;
end $function$;
