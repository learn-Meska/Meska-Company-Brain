-- Backup trainers, trainers saying they're available for one training, and assigning a trainer who is already booked.

-- Up to two backups per day or session, in order (Backup 1, Backup 2). They hold no time: no booking_locks rows. No
-- foreign key (like shadower_ids), so the trainers(...) embeds stay unambiguous. Rules in src/lib/backup-rules.ts.
alter table public.bookings add column if not exists backup_ids uuid[] not null default '{}';
alter table public.b2c_sessions add column if not exists backup_ids uuid[] not null default '{}';
alter table public.bookings add constraint bookings_two_backups check (cardinality(backup_ids) <= 2);
alter table public.b2c_sessions add constraint b2c_two_backups check (cardinality(backup_ids) <= 2);
create index if not exists bookings_backup_ids_idx on public.bookings using gin (backup_ids);
create index if not exists b2c_sessions_backup_ids_idx on public.b2c_sessions using gin (backup_ids);

-- Training Excellence assigned this trainer knowing they're on another training at the same time.
alter table public.bookings add column if not exists trainer_forced boolean not null default false;

-- A backup who becomes the trainer is no longer a backup.
create or replace function public.keep_backups_apart()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.trainer_id is not null then
    new.backup_ids := array_remove(new.backup_ids, new.trainer_id);
  end if;
  return new;
end $function$;
drop trigger if exists bookings_backups on public.bookings;
create trigger bookings_backups before insert or update on public.bookings for each row execute function public.keep_backups_apart();
drop trigger if exists b2c_sessions_backups on public.b2c_sessions;
create trigger b2c_sessions_backups before insert or update on public.b2c_sessions for each row execute function public.keep_backups_apart();

-- The overlap check: skipped for a forced trainer, and only run when the trainer, the hours or the day's being live
-- changed. Before, confirming a training failed if its trainer had since been added to an overlapping one.
create or replace function public.bookings_sync_locks()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare s slot_kind; who uuid; moved boolean := true;
begin
  delete from booking_locks where booking_id = new.id;
  if new.status in ('pending_approval','awaiting_trainer','confirmed') then
    if tg_op = 'UPDATE' then
      moved := old.status not in ('pending_approval','awaiting_trainer','confirmed')
        or (old.trainer_id, old.date, old.start_time, old.end_time) is distinct from (new.trainer_id, new.date, new.start_time, new.end_time);
    end if;
    if new.trainer_id is not null and moved and not new.trainer_forced then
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

-- "I am available for this": one trainer for one B2B day or B2C session. The date and hours are kept as they were
-- when they said so; an answer given for other hours no longer counts. session_id has no foreign key on purpose
-- (it is a booking or a B2C session, and a link to both bookings and trainers would make the embeds ambiguous).
create table if not exists public.training_availability (
  kind text not null check (kind in ('b2b', 'b2c')),
  session_id uuid not null,
  trainer_id uuid not null references public.trainers (id) on delete cascade,
  date date not null,
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default now(),
  primary key (kind, session_id, trainer_id)
);
create index if not exists training_availability_trainer on public.training_availability (trainer_id, date);
alter table public.training_availability enable row level security;

notify pgrst, 'reload schema';
