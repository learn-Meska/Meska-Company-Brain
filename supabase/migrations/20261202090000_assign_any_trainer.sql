-- Training Excellence may assign any active trainer, even one who hasn't marked the slot as available
-- (the app decides who may pick whom). A trainer still can't be booked twice in the same slot.
create or replace function public.bookings_sync_locks()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare s slot_kind;
begin
  delete from booking_locks where booking_id = new.id;
  if new.status in ('pending_approval','awaiting_trainer','confirmed') then
    foreach s in array new.slots loop
      begin
        insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.trainer_id, new.date, s);
      exception when unique_violation then
        raise exception 'slot_already_booked';
      end;
    end loop;
  end if;
  return new;
end $function$;
