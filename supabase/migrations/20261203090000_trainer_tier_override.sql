-- The tier an admin or Training Excellence chose for a trainer. Null: the tier follows the score.
alter table public.trainers add column if not exists tier_override uuid references public.tiers (id) on delete set null;
