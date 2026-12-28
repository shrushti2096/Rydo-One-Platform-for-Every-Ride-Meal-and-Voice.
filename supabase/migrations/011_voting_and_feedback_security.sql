-- 011_voting_and_feedback_security.sql (standalone & idempotent)
-- Safely creates missing mess/feedback tables (from 005 & 006) if not yet run,
-- then applies strict voting uniqueness, privacy RLS, staff-only totals RPC,
-- and blocks direct client inserts to public.feedback.
-- Does NOT modify public.profiles.

-- ============================================================================
-- 0. ENSURE BASE MESS & FEEDBACK TABLES EXIST
-- ============================================================================

create table if not exists public.dishes (
  id uuid primary key default gen_random_uuid(),
  name text unique not null check (char_length(trim(name)) between 1 and 120),
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  is_veg boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.mess_menu (
  id uuid primary key default gen_random_uuid(),
  menu_date date,
  day_of_week text,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  dish_name text not null,
  is_veg boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.voting_polls (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Weekly Menu Vote',
  closes_at timestamptz,
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dish_votes (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid references public.voting_polls(id) on delete set null,
  dish_id uuid references public.dishes(id) on delete set null,
  dish_name text not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  student_id uuid references auth.users(id) on delete set null,
  vote_date date not null default current_date,
  created_at timestamptz not null default now()
);

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'General',
  rating integer not null check (rating between 1 and 5),
  message text not null,
  created_at timestamptz not null default now()
);

alter table public.dishes enable row level security;
alter table public.mess_menu enable row level security;
alter table public.voting_polls enable row level security;
alter table public.dish_votes enable row level security;
alter table public.feedback enable row level security;

-- Base policies for dishes, mess_menu, and voting_polls (from 006_mess.sql).
drop policy if exists "dishes_select_all" on public.dishes;
create policy "dishes_select_all"
  on public.dishes for select
  to anon, authenticated
  using (true);

drop policy if exists "mess_menu_select_all" on public.mess_menu;
create policy "mess_menu_select_all"
  on public.mess_menu for select
  to anon, authenticated
  using (true);

drop policy if exists "voting_polls_select_all" on public.voting_polls;
create policy "voting_polls_select_all"
  on public.voting_polls for select
  to anon, authenticated
  using (true);

drop policy if exists "dishes_mess_write" on public.dishes;
create policy "dishes_mess_write"
  on public.dishes for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff', 'admin')
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff', 'admin')
    )
  );

drop policy if exists "mess_menu_mess_write" on public.mess_menu;
create policy "mess_menu_mess_write"
  on public.mess_menu for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff', 'admin')
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff', 'admin')
    )
  );

drop policy if exists "voting_polls_mess_write" on public.voting_polls;
create policy "voting_polls_mess_write"
  on public.voting_polls for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff', 'admin')
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff', 'admin')
    )
  );

-- ============================================================================
-- 1. DISH VOTES: remove student_email, ensure vote_date, deduplicate, unique
-- ============================================================================

alter table public.dish_votes
  add column if not exists vote_date date;

update public.dish_votes
set vote_date = coalesce((created_at at time zone 'UTC')::date, current_date)
where vote_date is null;

alter table public.dish_votes
  alter column vote_date set default current_date;

alter table public.dish_votes
  alter column vote_date set not null;

-- Safely remove existing duplicate votes per (student_id, meal_type, vote_date),
-- keeping the most recent vote (latest created_at, then highest id).
delete from public.dish_votes
where id in (
  select id
  from (
    select
      id,
      row_number() over (
        partition by student_id, meal_type, vote_date
        order by created_at desc, id desc
      ) as rn
    from public.dish_votes
    where student_id is not null
  ) ranked
  where ranked.rn > 1
);

alter table public.dish_votes
  drop column if exists student_email;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'dish_votes_student_meal_date_unique'
      and conrelid = 'public.dish_votes'::regclass
  ) then
    alter table public.dish_votes
      add constraint dish_votes_student_meal_date_unique
      unique (student_id, meal_type, vote_date);
  end if;
end $$;

create index if not exists dish_votes_poll_dish_idx
  on public.dish_votes (poll_id, dish_id);

-- ============================================================================
-- 2. DISH VOTES RLS: students read/insert ONLY their own vote
-- ============================================================================

drop policy if exists "dish_votes_select_all" on public.dish_votes;
drop policy if exists "dish_votes_insert_auth" on public.dish_votes;
drop policy if exists "dish_votes_select_own" on public.dish_votes;
drop policy if exists "dish_votes_insert_own" on public.dish_votes;

revoke all on table public.dish_votes from anon;
revoke update, delete on table public.dish_votes from authenticated;
grant select, insert on table public.dish_votes to authenticated;

create policy "dish_votes_select_own"
  on public.dish_votes for select
  to authenticated
  using (student_id = auth.uid());

create policy "dish_votes_insert_own"
  on public.dish_votes for insert
  to authenticated
  with check (
    student_id = auth.uid()
    and dish_id is not null
    and vote_date = current_date
    and meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')
    and (
      poll_id is null
      or exists (
        select 1
        from public.voting_polls p
        where p.id = poll_id
          and p.is_open = true
          and (p.closes_at is null or p.closes_at > now())
      )
    )
  );

-- ============================================================================
-- 3. SECURE STAFF VOTE TOTALS RPC (no student IDs, grouped strictly by dish_id)
-- ============================================================================

create or replace function public.get_dish_vote_totals(p_poll_id uuid default null)
returns table (
  dish_id uuid,
  meal_type text,
  vote_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_is_staff boolean;
begin
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and lower(p.role) in ('mess', 'mess_staff', 'admin', 'warden')
  ) into v_is_staff;

  if not coalesce(v_is_staff, false) then
    raise exception 'Only authorized mess staff, wardens, or admins can view vote totals.'
      using errcode = '42501';
  end if;

  return query
  select
    v.dish_id,
    v.meal_type,
    count(*)::bigint as vote_count
  from public.dish_votes v
  where v.dish_id is not null
    and (p_poll_id is null or v.poll_id = p_poll_id)
  group by v.dish_id, v.meal_type;
end;
$$;

revoke all on function public.get_dish_vote_totals(uuid) from public, anon;
grant execute on function public.get_dish_vote_totals(uuid) to authenticated;

-- ============================================================================
-- 4. FEEDBACK RLS: block ALL direct client inserts (Edge Function only)
-- ============================================================================

drop policy if exists "feedback_insert_public" on public.feedback;
drop policy if exists "feedback_no_direct_insert" on public.feedback;
revoke insert on table public.feedback from anon, authenticated;

drop policy if exists "feedback_staff_select" on public.feedback;
create policy "feedback_staff_select"
  on public.feedback for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('warden', 'coordinator', 'bus_coordinator', 'admin', 'mess', 'mess_staff')
    )
  );

-- ============================================================================
-- 5. ENABLE SUPABASE REALTIME ON MESS & FEEDBACK TABLES
-- ============================================================================

do $$
declare
  tbl text;
begin
  foreach tbl in array array['dishes', 'mess_menu', 'voting_polls', 'dish_votes', 'feedback']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
