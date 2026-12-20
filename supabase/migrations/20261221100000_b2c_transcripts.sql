-- The daily transcripts job now covers B2C sessions too: its PDF is a b2c_materials row of kind 'transcript'.
alter table public.b2c_materials drop constraint if exists b2c_materials_kind_check;
alter table public.b2c_materials add constraint b2c_materials_kind_check check (kind in ('content', 'audio', 'transcript'));

notify pgrst, 'reload schema';
