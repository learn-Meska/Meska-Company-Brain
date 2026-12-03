-- When the client's point of contact was last asked for the attendee list and logo, and at which address.
alter table public.training_certificates
  add column if not exists client_request_sent_at timestamptz,
  add column if not exists client_request_to text;
