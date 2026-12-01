-- Where a trainer stands on the onboarding line, from Contracting on (rules in src/lib/phase.ts).
alter table public.trainers add column if not exists phase text not null default 'contracting'
  check (phase in ('contracting', 'upskilling', 'shadowing', 'co_facilitating', 'active'));
-- Shadowing alongside their main phase.
alter table public.trainers add column if not exists also_shadowing boolean not null default false;

-- The optional shadower of a training day. Deliberately no foreign key: a second one from bookings to trainers
-- would make every "trainers(...)" embed ambiguous to PostgREST. booking_locks (below) checks the trainer exists.
alter table public.bookings add column if not exists shadower_id uuid;
do $$ begin
  alter table public.bookings add constraint bookings_shadower_not_trainer check (shadower_id is null or trainer_id is null or shadower_id <> trainer_id);
exception when duplicate_object then null; end $$;
create index if not exists bookings_shadower_id_idx on public.bookings (shadower_id) where shadower_id is not null;

-- A shadower holds the day's slots too, so nobody is booked to deliver or shadow twice at the same time.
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
