-- B2C sessions: the assigned trainer confirms, like a B2B training. A session with a new trainer is
-- "awaiting_trainer" until they confirm; trainer_asked_at is when they were emailed to confirm.
alter table public.b2c_sessions
  add column if not exists trainer_asked_at timestamptz,
  add column if not exists trainer_responded_at timestamptz,
  add column if not exists trainer_comment text;
