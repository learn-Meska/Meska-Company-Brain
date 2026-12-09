-- B2C sessions get a co-facilitator and shadowers, like B2B training days (rules in src/lib/phase.ts). No foreign
-- keys, for the same reason as on bookings. The Excel upload never writes these columns, so a re-upload keeps them.
alter table public.b2c_sessions add column if not exists cofacilitator_id uuid;
alter table public.b2c_sessions add column if not exists shadower_ids uuid[] not null default '{}';
create index if not exists b2c_sessions_shadower_ids_idx on public.b2c_sessions using gin (shadower_ids);
create index if not exists b2c_sessions_cofacilitator_idx on public.b2c_sessions (cofacilitator_id);
-- One role per person per session.
alter table public.b2c_sessions drop constraint if exists b2c_cofacilitator_alone;
alter table public.b2c_sessions add constraint b2c_cofacilitator_alone check (cofacilitator_id is null or trainer_id is null or cofacilitator_id <> trainer_id);
alter table public.b2c_sessions drop constraint if exists b2c_shadowers_alone;
alter table public.b2c_sessions add constraint b2c_shadowers_alone
  check (not coalesce(trainer_id = any(shadower_ids), false) and not coalesce(cofacilitator_id = any(shadower_ids), false));
