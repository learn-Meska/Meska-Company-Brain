-- Operations Coordinator: a login role of its own (not a portal) with a fixed set of Training Excellence accesses
-- (see OPERATIONS_ACCESS in src/lib/team-access.ts). app_users.role / roles[] use this enum.
alter type public.user_role add value if not exists 'operations';
