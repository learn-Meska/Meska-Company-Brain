-- Certificates of completion for B2B trainings. One row per training: its deal id, or its batch id for a
-- training added without a deal (or the booking id for a one-day training with neither).
create table if not exists public.training_certificates (
  training_key text primary key,
  -- the client's logo (PNG or JPG) in the private "certificates" bucket, top right of every certificate
  logo_path text,
  logo_name text,
  -- attendee names for a training without a deal; a deal's names come from deal_participants
  names jsonb,
  -- this training's own wording; empty uses the default in settings.certificates
  line1 text check (line1 is null or char_length(line1) <= 200),
  line2 text check (line2 is null or char_length(line2) <= 200),
  -- when the "certificates ready" email went out, and for which names, logo, wording, days and date
  ready_sent_at timestamptz,
  ready_signature text,
  -- the last day a "certificates not ready" email went out (at most one a day)
  missing_sent_on date,
  updated_by uuid references public.app_users (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- The app reads and writes only through the service role.
alter table public.training_certificates enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificates', 'certificates', false, 5242880, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;

-- Default wording ({days} and {date} are filled in), who gets the emails and who may manage certificates: Amr Khattab only.
insert into public.settings (key, value)
values ('certificates', '{"line1": "For Completing {days} Days of Meska’s AI Training", "line2": "{date}", "recipients": ["90c787f7-5651-450a-af2c-65877cda2794"], "managers": ["90c787f7-5651-450a-af2c-65877cda2794"]}')
on conflict (key) do nothing;

notify pgrst, 'reload schema';
