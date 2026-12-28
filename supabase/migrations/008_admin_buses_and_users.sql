-- 008_admin_buses_and_users.sql
-- Adds bus number & driver assignment columns to public.bus_routes
-- and creates public.deactivated_users so admins can deactivate/reactivate
-- accounts WITHOUT modifying public.profiles.

alter table public.bus_routes
  add column if not exists bus_number text;

alter table public.bus_routes
  add column if not exists driver_id uuid references auth.users(id) on delete set null;

alter table public.bus_routes
  add column if not exists driver_name text;

create index if not exists bus_routes_driver_id_idx
  on public.bus_routes (driver_id);

-- Track deactivated accounts without modifying public.profiles.
create table if not exists public.deactivated_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text,
  deactivated_by uuid references auth.users(id) on delete set null,
  deactivated_at timestamptz not null default now()
);

alter table public.deactivated_users enable row level security;

drop policy if exists "deactivated_users_select_self_or_admin" on public.deactivated_users;
create policy "deactivated_users_select_self_or_admin"
  on public.deactivated_users for select
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

drop policy if exists "deactivated_users_admin_insert" on public.deactivated_users;
create policy "deactivated_users_admin_insert"
  on public.deactivated_users for insert
  to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

drop policy if exists "deactivated_users_admin_delete" on public.deactivated_users;
create policy "deactivated_users_admin_delete"
  on public.deactivated_users for delete
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

-- Ensure admin write policies exist for bus_routes and bus_stops.
drop policy if exists "bus_routes_admin_write" on public.bus_routes;
create policy "bus_routes_admin_write"
  on public.bus_routes for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

drop policy if exists "bus_stops_admin_write" on public.bus_stops;
create policy "bus_stops_admin_write"
  on public.bus_stops for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

-- Enable Supabase Realtime for bus_routes, bus_stops, and deactivated_users.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'bus_routes'
  ) then
    alter publication supabase_realtime add table public.bus_routes;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'bus_stops'
  ) then
    alter publication supabase_realtime add table public.bus_stops;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'deactivated_users'
  ) then
    alter publication supabase_realtime add table public.deactivated_users;
  end if;
end $$;
