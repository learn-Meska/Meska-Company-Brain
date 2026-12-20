-- Emails to the client's point of contact about a training's dates: the welcome with the confirmed dates
-- (kind 'confirmation') and the reminder the day before Day 1 (kind 'reminder'). One row per training and kind.
-- Nothing is sent until someone approves it: "Confirm" sets approved_at and send_on, "Send now" sends at once.
create table if not exists public.client_emails (
  training_key text not null,
  kind text not null check (kind in ('confirmation', 'reminder')),
  -- the text as approved, and who it goes to
  subject text,
  body text,
  approved_at timestamptz,
  approved_by uuid,
  approved_signature text,
  send_to text,
  send_on date,
  -- when it went out (or was ticked by hand, by_hand), and the dates and places it told the client
  sent_at timestamptz,
  sent_to text,
  by_hand boolean not null default false,
  days_signature text,
  -- the dates the "ready to send" alert was about, so it goes once, and the day of the last SLA reminder
  notified_signature text,
  reminded_on date,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (training_key, kind)
);
alter table public.client_emails enable row level security;

-- Optional, from the New deal form: what the client should prepare before the training.
alter table public.deals add column if not exists client_needs text;

notify pgrst, 'reload schema';
