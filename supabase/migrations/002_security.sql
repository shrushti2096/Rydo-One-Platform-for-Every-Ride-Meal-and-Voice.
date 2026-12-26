-- 002_security.sql
-- Row Level Security policies for bus tracking tables.

alter table public.bus_routes enable row level security;
alter table public.bus_stops enable row level security;
alter table public.bus_locations enable row level security;
alter table public.boarding_requests enable row level security;

-- Read access for routes, stops, and live bus locations.
drop policy if exists "bus_routes_select_all" on public.bus_routes;
create policy "bus_routes_select_all"
  on public.bus_routes for select
  to authenticated, anon
  using (true);

drop policy if exists "bus_stops_select_all" on public.bus_stops;
create policy "bus_stops_select_all"
  on public.bus_stops for select
  to authenticated, anon
  using (true);

drop policy if exists "bus_locations_select_all" on public.bus_locations;
create policy "bus_locations_select_all"
  on public.bus_locations for select
  to authenticated, anon
  using (true);

-- Drivers and admins can publish and clear live bus locations.
drop policy if exists "bus_locations_driver_write" on public.bus_locations;
create policy "bus_locations_driver_write"
  on public.bus_locations for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('driver', 'admin')
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('driver', 'admin')
    )
  );

-- Admins can manage bus routes and stops.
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

-- Authenticated users can submit boarding intents ("I'm coming").
drop policy if exists "boarding_requests_insert" on public.boarding_requests;
create policy "boarding_requests_insert"
  on public.boarding_requests for insert
  to authenticated
  with check (student_id is null or student_id = auth.uid());

drop policy if exists "boarding_requests_staff_select" on public.boarding_requests;
create policy "boarding_requests_staff_select"
  on public.boarding_requests for select
  to authenticated
  using (
    student_id = auth.uid()
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('driver', 'admin', 'coordinator', 'warden')
    )
  );
