-- A training day can have several shadowers (rules in src/lib/phase.ts). shadower_ids replaces shadower_id; no
-- foreign key, for the same reason as before. booking_locks (below) still gives each of them the day's slots.
alter table public.bookings add column if not exists shadower_ids uuid[] not null default '{}';
create index if not exists bookings_shadower_ids_idx on public.bookings using gin (shadower_ids);
drop index if exists public.bookings_shadower_id_idx;

-- shadower_id is no longer used. Kept only so a request from the previous app version (while it is replaced)
-- lands in the list instead of failing.
create or replace function public.bookings_fold_shadower()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.shadower_id is not null then
    if not new.shadower_id = any(new.shadower_ids) then new.shadower_ids := new.shadower_ids || new.shadower_id; end if;
    new.shadower_id := null;
  end if;
  return new;
end $function$;
drop trigger if exists bookings_fold_shadower on public.bookings;
create trigger bookings_fold_shadower before insert or update on public.bookings for each row execute function public.bookings_fold_shadower();

-- One role per person per day.
alter table public.bookings drop constraint if exists bookings_shadower_not_trainer;
alter table public.bookings drop constraint if exists bookings_cofacilitator_alone;
alter table public.bookings add constraint bookings_cofacilitator_alone check (cofacilitator_id is null or trainer_id is null or cofacilitator_id <> trainer_id);
alter table public.bookings add constraint bookings_shadowers_alone
  check (not coalesce(trainer_id = any(shadower_ids), false) and not coalesce(cofacilitator_id = any(shadower_ids), false));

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
        begin
          insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, new.cofacilitator_id, new.date, s);
        exception when unique_violation then
          raise exception 'cofacilitator_already_booked';
        end;
      end if;
      foreach who in array new.shadower_ids loop
        begin
          insert into booking_locks (booking_id, trainer_id, date, slot) values (new.id, who, new.date, s);
        exception when unique_violation then
          raise exception 'shadower_already_booked';
        end;
      end loop;
    end loop;
  end if;
  return new;
end $function$;

-- Last, so the new lock rule above gives the moved shadowers their slots.
update public.bookings set shadower_ids = array[shadower_id], shadower_id = null where shadower_id is not null;
