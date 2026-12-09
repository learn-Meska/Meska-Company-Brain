-- The Zoom (or other meeting) link of an online training day or B2C session, set on its page by whoever has
-- "Edit location & Zoom link" (te.location) or "Edit trainings" (te.edit). The Excel upload never writes it.
alter table public.bookings add column if not exists meeting_link text;
alter table public.b2c_sessions add column if not exists meeting_link text;
