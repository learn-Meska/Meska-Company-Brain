-- What the 5 PM transcripts job sums up from a training day's or B2C session's transcript and feedback.
-- summary = {"covered": [...], "questions": [...], "improve": [...]}, in Egyptian Arabic like the transcript PDF.
create table if not exists public.session_summaries (
  kind text not null check (kind in ('b2b', 'b2c')),
  session_id uuid not null,
  summary jsonb not null,
  feedback_count integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (kind, session_id)
);
alter table public.session_summaries enable row level security;

notify pgrst, 'reload schema';
