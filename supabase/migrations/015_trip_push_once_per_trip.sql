-- ============================================================================
-- 015_trip_push_once_per_trip.sql
-- Safe incremental migration for projects that already ran 014.
-- Adds atomic once-per-trip tracking columns to public.trip_notifications
-- and ensures multiple device subscriptions per student are allowed.
-- ============================================================================

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

alter table public.trip_notifications
  add column if not exists push_sent_at timestamptz,
  add column if not exists push_sent_count integer not null default 0,
  add column if not exists push_failed_count integer not null default 0;

notify pgrst, 'reload schema';
