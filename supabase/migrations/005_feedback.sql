-- 005_feedback.sql
-- Smart Hostel anonymous student feedback table (does not modify public.profiles).

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'General',
  rating integer not null check (rating between 1 and 5),
  message text not null,
  created_at timestamptz not null default now()
);

alter table public.feedback enable row level security;

-- Students (or anonymous submissions) can insert feedback without attaching identity.
drop policy if exists "feedback_insert_public" on public.feedback;
create policy "feedback_insert_public"
  on public.feedback for insert
  to anon, authenticated
  with check (true);

-- Authorized staff (warden, coordinator, admin, mess) can read anonymous feedback.
drop policy if exists "feedback_staff_select" on public.feedback;
create policy "feedback_staff_select"
  on public.feedback for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('warden', 'coordinator', 'admin', 'mess', 'mess_staff')
    )
  );

-- Enable Supabase Realtime on public.feedback.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'feedback'
  ) then
    alter publication supabase_realtime add table public.feedback;
  end if;
end $$;
