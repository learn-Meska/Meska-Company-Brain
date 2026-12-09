-- Files on a B2C session's ticket: content the booking team shares with the trainer, and the session audio.
-- Stored in the private "materials" bucket under b2c/<session id>/ (audio files are named audio-…).
create table if not exists public.b2c_materials (
  id uuid primary key default gen_random_uuid(),
  b2c_session_id uuid not null references public.b2c_sessions(id) on delete cascade,
  kind text not null check (kind in ('content', 'audio')),
  file_path text not null unique,
  file_name text not null,
  size_bytes bigint,
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists b2c_materials_session_idx on public.b2c_materials (b2c_session_id);
-- Read and written only by the server (service role), like every other table.
alter table public.b2c_materials enable row level security;
