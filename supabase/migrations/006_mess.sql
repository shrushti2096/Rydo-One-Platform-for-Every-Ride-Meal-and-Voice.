-- 006_mess.sql
-- Smart Hostel Mess Management tables (does not modify public.profiles).
-- Tables: dishes, mess_menu, voting_polls, dish_votes.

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
  student_email text,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security.
alter table public.dishes enable row level security;
alter table public.mess_menu enable row level security;
alter table public.voting_polls enable row level security;
alter table public.dish_votes enable row level security;

-- Read policies (students, staff, and anon menu view).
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

drop policy if exists "dish_votes_select_all" on public.dish_votes;
create policy "dish_votes_select_all"
  on public.dish_votes for select
  to anon, authenticated
  using (true);

-- Write policies: Mess staff & Admins manage dishes, menus, and voting polls.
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

-- Students / authenticated users can cast dish votes.
drop policy if exists "dish_votes_insert_auth" on public.dish_votes;
create policy "dish_votes_insert_auth"
  on public.dish_votes for insert
  to anon, authenticated
  with check (true);

-- Enable Supabase Realtime on all 4 mess tables.
do $$
declare
  tbl text;
begin
  foreach tbl in array array['dishes', 'mess_menu', 'voting_polls', 'dish_votes']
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
