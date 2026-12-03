-- Ticked by hand on the certificates dashboard: when the certificates were printed, and when they were
-- handed to the trainer who gives them to the client.
alter table public.training_certificates
  add column if not exists printed_at timestamptz,
  add column if not exists delivered_at timestamptz;
