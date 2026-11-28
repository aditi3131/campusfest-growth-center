-- CampusFest Growth Center: Supabase schema.
-- Run once in the Supabase dashboard (SQL Editor → New query → paste → Run). Safe to re-run.

-- 1. App state: one row per workspace, the whole state as jsonb.
create table if not exists public.campusfest_state (
  id              text primary key,            -- workspace id (CAMPUSFEST_WORKSPACE, default 'default')
  state           jsonb not null,              -- tasks, weekly actuals, budgets, decisions, levers, experiments, fest plan, activity
  schema_version  int  not null,
  dataset_version text,                        -- null = pristine dataset; otherwise an uploaded file in Storage
  updated_at      timestamptz not null default now()
);

alter table public.campusfest_state enable row level security;

-- Table privileges for the API roles. Newer Supabase projects no longer grant these automatically
-- on new public tables; without them every request fails with "permission denied (42501)".
grant usage on schema public to anon, service_role;
grant select, insert, update on public.campusfest_state to anon;
grant all on public.campusfest_state to service_role;

-- Demo policies: anyone holding the anon key can read and write this table.
-- For anything beyond a demo, drop these and set SUPABASE_SERVICE_ROLE_KEY on the server
-- (it bypasses RLS and never reaches the browser), or add Supabase Auth and scope by user.
drop policy if exists "campusfest_state anon select" on public.campusfest_state;
drop policy if exists "campusfest_state anon insert" on public.campusfest_state;
drop policy if exists "campusfest_state anon update" on public.campusfest_state;
create policy "campusfest_state anon select" on public.campusfest_state for select to anon using (true);
create policy "campusfest_state anon insert" on public.campusfest_state for insert to anon with check (true);
create policy "campusfest_state anon update" on public.campusfest_state for update to anon using (true) with check (true);

-- 2. Storage bucket for uploaded ("mutated") Attendee Dataset workbooks.
insert into storage.buckets (id, name, public)
values ('campusfest-datasets', 'campusfest-datasets', false)
on conflict (id) do nothing;

drop policy if exists "campusfest datasets select" on storage.objects;
drop policy if exists "campusfest datasets insert" on storage.objects;
drop policy if exists "campusfest datasets update" on storage.objects;
drop policy if exists "campusfest datasets delete" on storage.objects;
create policy "campusfest datasets select" on storage.objects for select to anon using (bucket_id = 'campusfest-datasets');
create policy "campusfest datasets insert" on storage.objects for insert to anon with check (bucket_id = 'campusfest-datasets');
create policy "campusfest datasets update" on storage.objects for update to anon using (bucket_id = 'campusfest-datasets');
create policy "campusfest datasets delete" on storage.objects for delete to anon using (bucket_id = 'campusfest-datasets');
