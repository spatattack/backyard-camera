begin;
-- colors and sky_color are measured on the device at capture time.
-- subjects is written after upload by the tagging route, using the service role.
alter table public.captures
 add column colors jsonb check (jsonb_typeof(colors) = 'array' and jsonb_array_length(colors) <= 8 and octet_length(colors::text) <= 1024),
 add column sky_color jsonb check (jsonb_typeof(sky_color) = 'object' and octet_length(sky_color::text) <= 256),
 add column subjects text[] check (cardinality(subjects) <= 10),
 add column subjects_at timestamptz;
grant insert (colors, sky_color) on public.captures to authenticated;
create index captures_untagged_idx on public.captures(captured_at desc) where trigger = 'motion' and subjects_at is null;
commit;
