-- Operations Coordinator invites: access_invites.category must accept 'operations' (already applied in Supabase).
alter table public.access_invites drop constraint access_invites_category_check;
alter table public.access_invites add constraint access_invites_category_check check (category = any (array['approver','growth','content','operations','admin']));
