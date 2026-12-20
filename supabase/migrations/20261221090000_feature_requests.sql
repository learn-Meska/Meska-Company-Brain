-- Feature requests: anyone with a login asks for a feature or reports a problem; the managers
-- (settings.feature_requests.managers, else the client email managers) answer, set a status and an expected date.
create table if not exists public.feature_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('idea', 'problem')),
  area text not null,
  title text not null,
  description text not null,
  -- paths in the feature-requests bucket
  images text[] not null default '{}',
  status text not null default 'new' check (status in ('new', 'planned', 'in_progress', 'done', 'declined', 'merged')),
  expected_on date,
  -- merged into another request (status 'merged'): it follows that one's status
  merged_into uuid references public.feature_requests (id) on delete set null,
  -- who asked; the name and role are kept as they were at the time
  created_by uuid references public.app_users (id) on delete set null,
  created_by_name text not null,
  created_by_role text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists feature_requests_created_by on public.feature_requests (created_by);
create index if not exists feature_requests_merged_into on public.feature_requests (merged_into);

-- The history of a request: replies from both sides and every change of status or expected date.
create table if not exists public.feature_request_updates (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.feature_requests (id) on delete cascade,
  author_id uuid references public.app_users (id) on delete set null,
  author_name text not null,
  by_manager boolean not null default false,
  message text,
  status_from text,
  status_to text,
  expected_from date,
  expected_to date,
  created_at timestamptz not null default now()
);
create index if not exists feature_request_updates_request on public.feature_request_updates (request_id, created_at);

alter table public.feature_requests enable row level security;
alter table public.feature_request_updates enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('feature-requests', 'feature-requests', false, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- Who sees every request and answers it: Amr Khattab only (add a login id to share it).
insert into public.settings (key, value)
values ('feature_requests', '{"managers": ["90c787f7-5651-450a-af2c-65877cda2794"]}')
on conflict (key) do nothing;

notify pgrst, 'reload schema';
