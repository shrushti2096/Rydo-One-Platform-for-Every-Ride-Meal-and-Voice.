-- Migration: 012_feedback_summaries.sql
-- Purpose: Store AI-generated anonymous feedback summaries with strict role-based RLS.
--   - mess / mess_staff           -> SELECT category = 'mess' only
--   - coordinator / bus_coordinator -> SELECT category = 'bus' only
--   - warden                      -> SELECT category = 'general' only
--   - student / driver / admin / deactivated -> NO access
--   - INSERT / UPDATE / DELETE    -> Edge Function (service_role) only
--
-- Safe to run multiple times (idempotent). Does NOT modify public.profiles.

create extension if not exists pgcrypto;

-- Ensure deactivated_users exists so active-status RLS policies work even if
-- 008_admin_buses_and_users.sql has not been executed yet.
create table if not exists public.deactivated_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text,
  deactivated_at timestamptz not null default now()
);

alter table public.deactivated_users enable row level security;

create table if not exists public.feedback_summaries (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('mess', 'bus', 'general')),
  date_from date not null,
  date_to date not null,
  overview text not null,
  main_issues jsonb not null default '[]'::jsonb,
  positive_points jsonb not null default '[]'::jsonb,
  suggested_actions jsonb not null default '[]'::jsonb,
  comments_analyzed integer not null check (comments_analyzed >= 0),
  total_matching integer not null default 0 check (total_matching >= 0),
  omitted_count integer not null default 0 check (omitted_count >= 0),
  truncated_count integer not null default 0 check (truncated_count >= 0),
  model_used text,
  generated_at timestamptz not null default now(),
  constraint feedback_summaries_valid_date_range check (date_to >= date_from),
  constraint feedback_summaries_issues_is_array check (jsonb_typeof(main_issues) = 'array'),
  constraint feedback_summaries_positives_is_array check (jsonb_typeof(positive_points) = 'array'),
  constraint feedback_summaries_actions_is_array check (jsonb_typeof(suggested_actions) = 'array')
);

create index if not exists idx_feedback_summaries_category_generated
  on public.feedback_summaries (category, generated_at desc);

alter table public.feedback_summaries enable row level security;

-- Lock down privileges: only service_role (Edge Function) may write; only
-- authenticated users matching the role policies below may read.
revoke all on public.feedback_summaries from anon;
revoke insert, update, delete, truncate on public.feedback_summaries from authenticated;
grant select on public.feedback_summaries to authenticated;

drop policy if exists "feedback_summaries_mess_select" on public.feedback_summaries;
create policy "feedback_summaries_mess_select"
  on public.feedback_summaries
  for select
  to authenticated
  using (
    category = 'mess'
    and not exists (
      select 1
      from public.deactivated_users d
      where d.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff')
    )
  );

drop policy if exists "feedback_summaries_bus_select" on public.feedback_summaries;
create policy "feedback_summaries_bus_select"
  on public.feedback_summaries
  for select
  to authenticated
  using (
    category = 'bus'
    and not exists (
      select 1
      from public.deactivated_users d
      where d.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('coordinator', 'bus_coordinator')
    )
  );

drop policy if exists "feedback_summaries_warden_select" on public.feedback_summaries;
create policy "feedback_summaries_warden_select"
  on public.feedback_summaries
  for select
  to authenticated
  using (
    category = 'general'
    and not exists (
      select 1
      from public.deactivated_users d
      where d.user_id = auth.uid()
    )
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) = 'warden'
    )
  );

-- Enable Realtime updates so staff see newly generated summaries without reloading.
do $$
begin
  alter publication supabase_realtime add table public.feedback_summaries;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
