-- Shooting days: a video shoot booked on one training day (B2B) or B2C session, by a company admin or a login with
-- "Book shooting" (growth.shooting). While a day has a shooting, any change to its date, time, location or format,
-- its cancellation or its removal is queued in shooting_alerts by the triggers below, whoever made it (the app or a
-- direct database edit). The app sends the queue at once after its own changes, and /api/cron/feedback-reports
-- sends anything left every 5 minutes, as an URGENT email to settings.shooting_alerts.user_ids.
alter table public.bookings add column if not exists shooting_booked_at timestamptz;
alter table public.bookings add column if not exists shooting_booked_by uuid;
alter table public.b2c_sessions add column if not exists shooting_booked_at timestamptz;
alter table public.b2c_sessions add column if not exists shooting_booked_by uuid;

create table if not exists public.shooting_alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('b2b', 'b2c')),
  session_id uuid not null,
  -- 'changed' or 'deleted'
  change text not null check (change in ('changed', 'deleted')),
  before jsonb not null,
  after jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists shooting_alerts_unsent on public.shooting_alerts (created_at) where sent_at is null;
alter table public.shooting_alerts enable row level security;

create or replace function public.shooting_snapshot(r jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'date', r->>'date', 'start_time', r->>'start_time', 'end_time', r->>'end_time',
    'location', r->>'location', 'status', r->>'status', 'format', r->>'format',
    'title', coalesce(r->>'program_name', r->>'program'), 'cohort', r->>'cohort', 'session', r->>'session',
    'day_number', r->>'day_number', 'batch_id', r->>'batch_id', 'deal_id', r->>'deal_id')
$$;

create or replace function public.queue_shooting_alert() returns trigger language plpgsql security definer set search_path = public as $$
declare
  kind text := case when tg_table_name = 'bookings' then 'b2b' else 'b2c' end;
  o jsonb;
  n jsonb;
begin
  if old.shooting_booked_at is null then
    return coalesce(new, old);
  end if;
  o := public.shooting_snapshot(to_jsonb(old));
  if tg_op = 'DELETE' then
    insert into public.shooting_alerts (kind, session_id, change, before) values (kind, old.id, 'deleted', o);
    return old;
  end if;
  -- the shooting itself was cancelled: nothing to warn about
  if new.shooting_booked_at is null then
    return new;
  end if;
  n := public.shooting_snapshot(to_jsonb(new));
  if (o->>'date', o->>'start_time', o->>'end_time', o->>'location', o->>'format') is distinct from
     (n->>'date', n->>'start_time', n->>'end_time', n->>'location', n->>'format')
     or ((o->>'status') = 'cancelled') is distinct from ((n->>'status') = 'cancelled') then
    insert into public.shooting_alerts (kind, session_id, change, before, after) values (kind, new.id, 'changed', o, n);
  end if;
  return new;
end $$;

drop trigger if exists bookings_shooting_alert on public.bookings;
create trigger bookings_shooting_alert after update or delete on public.bookings
  for each row execute function public.queue_shooting_alert();
drop trigger if exists b2c_sessions_shooting_alert on public.b2c_sessions;
create trigger b2c_sessions_shooting_alert after update or delete on public.b2c_sessions
  for each row execute function public.queue_shooting_alert();
