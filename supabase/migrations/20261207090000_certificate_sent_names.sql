-- Which names went out in the latest certificates email, and in the one before it,
-- so a later addition can be printed on its own ("new names only").
alter table public.training_certificates
  add column if not exists sent_names jsonb,
  add column if not exists prev_sent_names jsonb;
