-- The optional co-facilitator of a training day. No foreign key, for the same reason as shadower_id.
alter table public.bookings add column if not exists cofacilitator_id uuid;
do $$ begin
  alter table public.bookings add constraint bookings_cofacilitator_alone
    check (cofacilitator_id is null or ((trainer_id is null or cofacilitator_id <> trainer_id) and (shadower_id is null or cofacilitator_id <> shadower_id)));
exception when duplicate_object then null; end $$;
create index if not exists bookings_cofacilitator_id_idx on public.bookings (cofacilitator_id) where cofacilitator_id is not null;

-- The co-facilitator holds the day's slots too.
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
      if new.cofacilitator_id is not null then
        begin
          insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.cofacilitator_id, new.date, s);
        exception when unique_violation then
          raise exception 'cofacilitator_already_booked';
        end;
      end if;
      if new.shadower_id is not null then
        begin
          insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.shadower_id, new.date, s);
        exception when unique_violation then
          raise exception 'shadower_already_booked';
        end;
      end if;
    end loop;
  end if;
  return new;
end $function$;
