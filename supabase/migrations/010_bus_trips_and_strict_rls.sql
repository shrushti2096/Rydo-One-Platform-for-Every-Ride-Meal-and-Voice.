-- 010_bus_trips_and_strict_rls.sql
-- Standalone, idempotent migration for:
--   1. Ensuring bus_routes (with bus_number, driver_id, driver_name), bus_stops, bus_locations, boarding_requests
--   2. public.bus_trips (active/ended trip lifecycle, one active trip per route)
--   3. One "I'm coming" check-in per student per trip (unique partial index on boarding_requests)
--   4. Strict RLS:
--        - ONLY the assigned driver (bus_routes.driver_id = auth.uid()) or admin can write bus_locations & bus_trips
--        - Drivers CANNOT select raw boarding_requests rows (zero student IDs/names/emails exposed)
--        - Students can only insert/view/delete their own boarding_requests rows
--   5. Anonymous aggregate RPC public.get_bus_stop_counts(...) returning counts per stop ONLY
--   6. Supabase Realtime publication setup
--
-- Safe to run multiple times. Does NOT modify public.profiles.

-- 1. Ensure core bus tables & driver-assignment columns exist.
create table if not exists public.bus_routes (
  code text primary key,
  name text not null,
  capacity integer not null default 40 check (capacity > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.bus_routes
  add column if not exists bus_number text;

alter table public.bus_routes
  add column if not exists driver_id uuid references auth.users(id) on delete set null;

alter table public.bus_routes
  add column if not exists driver_name text;

create index if not exists bus_routes_driver_id_idx
  on public.bus_routes (driver_id);

create table if not exists public.bus_stops (
  route_code text not null references public.bus_routes(code) on delete cascade,
  stop_order integer not null check (stop_order > 0),
  name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  primary key (route_code, stop_order)
);

create table if not exists public.bus_locations (
  route_code text primary key references public.bus_routes(code) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  updated_at timestamptz not null default now()
);

-- 2. Trips table (one active trip per route at a time).
create table if not exists public.bus_trips (
  id uuid primary key default gen_random_uuid(),
  route_code text not null references public.bus_routes(code) on delete cascade,
  driver_id uuid references auth.users(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'ended')),
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

create unique index if not exists bus_trips_one_active_per_route_idx
  on public.bus_trips (route_code)
  where status = 'active';

create index if not exists bus_trips_route_started_idx
  on public.bus_trips (route_code, started_at desc);

-- 3. Boarding requests ("I'm coming") with trip link & one-per-student-per-trip constraint.
create table if not exists public.boarding_requests (
  id uuid primary key default gen_random_uuid(),
  route_code text not null,
  stop_order integer not null,
  stop_name text not null,
  student_id uuid references auth.users(id) on delete set null,
  student_email text,
  created_at timestamptz not null default now()
);

alter table public.boarding_requests
  add column if not exists trip_id uuid references public.bus_trips(id) on delete cascade;

create index if not exists boarding_requests_route_trip_stop_idx
  on public.boarding_requests (route_code, trip_id, stop_order);

-- Strictly enforce ONE check-in per student per trip in PostgreSQL.
create unique index if not exists boarding_requests_one_per_student_trip_idx
  on public.boarding_requests (trip_id, student_id)
  where trip_id is not null and student_id is not null;

-- 4. Enable Row Level Security on all bus tables.
alter table public.bus_routes enable row level security;
alter table public.bus_stops enable row level security;
alter table public.bus_locations enable row level security;
alter table public.bus_trips enable row level security;
alter table public.boarding_requests enable row level security;

-- Helper predicates (security definer is NOT needed; policies read public.profiles / public.bus_routes directly).

-- bus_routes: everyone can read; only admins can modify.
drop policy if exists "bus_routes_select_all" on public.bus_routes;
create policy "bus_routes_select_all"
  on public.bus_routes for select
  to authenticated, anon
  using (true);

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

-- bus_stops: everyone can read; only admins can modify.
drop policy if exists "bus_stops_select_all" on public.bus_stops;
create policy "bus_stops_select_all"
  on public.bus_stops for select
  to authenticated, anon
  using (true);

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

-- bus_locations: everyone can read; ONLY the assigned driver for that route OR admin can write.
drop policy if exists "bus_locations_select_all" on public.bus_locations;
create policy "bus_locations_select_all"
  on public.bus_locations for select
  to authenticated, anon
  using (true);

drop policy if exists "bus_locations_driver_write" on public.bus_locations;
drop policy if exists "bus_locations_assigned_driver_write" on public.bus_locations;
create policy "bus_locations_assigned_driver_write"
  on public.bus_locations for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
    or (
      exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and lower(p.role) = 'driver'
      )
      and exists (
        select 1 from public.bus_routes r
        where r.code = bus_locations.route_code
          and r.driver_id = auth.uid()
      )
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
    or (
      exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and lower(p.role) = 'driver'
      )
      and exists (
        select 1 from public.bus_routes r
        where r.code = bus_locations.route_code
          and r.driver_id = auth.uid()
      )
    )
  );

-- bus_trips: everyone can read; ONLY the assigned driver for that route OR admin can start/end trips.
drop policy if exists "bus_trips_select_all" on public.bus_trips;
create policy "bus_trips_select_all"
  on public.bus_trips for select
  to authenticated, anon
  using (true);

drop policy if exists "bus_trips_insert_assigned_driver" on public.bus_trips;
create policy "bus_trips_insert_assigned_driver"
  on public.bus_trips for insert
  to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
    or (
      driver_id = auth.uid()
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and lower(p.role) = 'driver'
      )
      and exists (
        select 1 from public.bus_routes r
        where r.code = bus_trips.route_code
          and r.driver_id = auth.uid()
      )
    )
  );

drop policy if exists "bus_trips_update_assigned_driver" on public.bus_trips;
create policy "bus_trips_update_assigned_driver"
  on public.bus_trips for update
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
    or (
      exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and lower(p.role) = 'driver'
      )
      and (
        driver_id = auth.uid()
        or exists (
          select 1 from public.bus_routes r
          where r.code = bus_trips.route_code
            and r.driver_id = auth.uid()
        )
      )
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
    or (
      exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and lower(p.role) = 'driver'
      )
      and (
        driver_id = auth.uid()
        or exists (
          select 1 from public.bus_routes r
          where r.code = bus_trips.route_code
            and r.driver_id = auth.uid()
        )
      )
    )
  );

drop policy if exists "bus_trips_delete_admin" on public.bus_trips;
create policy "bus_trips_delete_admin"
  on public.bus_trips for delete
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

-- boarding_requests: strict privacy!
-- Students can ONLY insert, view, and cancel their own rows.
-- Admins can view/delete for moderation.
-- Drivers CANNOT directly SELECT boarding_requests (they use public.get_bus_stop_counts RPC).
drop policy if exists "boarding_requests_insert" on public.boarding_requests;
drop policy if exists "boarding_requests_staff_select" on public.boarding_requests;
drop policy if exists "boarding_requests_self_insert" on public.boarding_requests;
drop policy if exists "boarding_requests_self_or_admin_select" on public.boarding_requests;
drop policy if exists "boarding_requests_self_or_admin_delete" on public.boarding_requests;

create policy "boarding_requests_self_insert"
  on public.boarding_requests for insert
  to authenticated
  with check (
    student_id = auth.uid()
    and (
      trip_id is null
      or exists (
        select 1 from public.bus_trips t
        where t.id = boarding_requests.trip_id
          and t.route_code = boarding_requests.route_code
          and t.status = 'active'
      )
    )
  );

create policy "boarding_requests_self_or_admin_select"
  on public.boarding_requests for select
  to authenticated
  using (
    student_id = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

create policy "boarding_requests_self_or_admin_delete"
  on public.boarding_requests for delete
  to authenticated
  using (
    student_id = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and lower(p.role) = 'admin'
    )
  );

-- 5. Anonymous aggregate RPC for drivers & authorized staff.
-- Returns ONLY per-stop counts and latest timestamp — NEVER student names, emails, or UUIDs.
drop function if exists public.get_bus_stop_counts(text, uuid, timestamptz);
create or replace function public.get_bus_stop_counts(
  p_route_code text,
  p_trip_id uuid default null,
  p_since timestamptz default null
)
returns table (
  stop_order integer,
  stop_name text,
  waiting_count bigint,
  latest_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_is_assigned boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select lower(coalesce(p.role, ''))
    into v_role
  from public.profiles p
  where p.id = v_uid;

  if v_role not in ('driver', 'admin', 'coordinator', 'bus_coordinator', 'warden') then
    raise exception 'Not authorized to view bus stop counts';
  end if;

  if v_role = 'driver' then
    select exists (
      select 1 from public.bus_routes r
      where r.code = p_route_code
        and r.driver_id = v_uid
    ) into v_is_assigned;

    if not v_is_assigned then
      raise exception 'You are not assigned to route %', p_route_code;
    end if;
  end if;

  return query
  with filtered as (
    select
      br.stop_order,
      br.stop_name,
      coalesce(br.student_id::text, br.id::text) as anon_key,
      br.created_at
    from public.boarding_requests br
    where br.route_code = p_route_code
      and (p_trip_id is null or br.trip_id = p_trip_id)
      and (p_since is null or br.created_at >= p_since)
  ),
  agg as (
    select
      f.stop_order,
      max(f.stop_name) as stop_name,
      count(distinct f.anon_key)::bigint as waiting_count,
      max(f.created_at) as latest_at
    from filtered f
    group by f.stop_order
  )
  select
    coalesce(bs.stop_order, a.stop_order) as stop_order,
    coalesce(bs.name, a.stop_name, 'Stop ' || coalesce(bs.stop_order, a.stop_order)::text) as stop_name,
    coalesce(a.waiting_count, 0::bigint) as waiting_count,
    a.latest_at
  from public.bus_stops bs
  full outer join agg a
    on bs.stop_order = a.stop_order
   and bs.route_code = p_route_code
  where bs.route_code = p_route_code or a.stop_order is not null
  order by coalesce(bs.stop_order, a.stop_order) asc;
end;
$$;

revoke execute on function public.get_bus_stop_counts(text, uuid, timestamptz) from public, anon;
grant execute on function public.get_bus_stop_counts(text, uuid, timestamptz) to authenticated;

-- 6. Ensure Supabase Realtime publication includes all bus tables.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['bus_routes', 'bus_stops', 'bus_locations', 'bus_trips', 'boarding_requests'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end $$;
