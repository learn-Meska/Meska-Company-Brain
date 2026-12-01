-- The admins' copy of each session's feedback (/api/cron/feedback): when the newest answer already emailed came in.
-- Null: nothing emailed yet. A later answer (the QR code can work any time) sends an updated copy.
alter table public.bookings add column if not exists feedback_emailed_at timestamptz;
alter table public.b2c_sessions add column if not exists feedback_emailed_at timestamptz;
