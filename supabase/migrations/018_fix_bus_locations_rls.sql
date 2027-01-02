-- ============================================================================
-- 018_fix_bus_locations_rls.sql
-- Fixes HTTP 403 (Forbidden) on POST /rest/v1/bus_locations?on_conflict=route_code
-- caused by missing table grants, stale overlapping RLS policies from 002/010,
-- or case-sensitive route_code matching.
--
-- Keeps strict security intact:
--   - ONLY the assigned active driver (bus_routes.driver_id = auth.uid()) or
--     an active admin / super_admin can insert, update, or delete bus_locations
--     and bus_trips.
--   - Students, coordinators, wardens, and anonymous callers can NEVER write
--     bus_locations.
-- ============================================================================

-- 1. Ensure helper functions exist and match route_code case-insensitively
create or replace function public.rydo_is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    auth.uid() is not null
    and not exists (
      select 1
      from public.deactivated_users d
      where d.user_id = auth.uid()
    );
$$;

create or replace function public.rydo_is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.rydo_is_active_user()
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and lower(coalesce(p.role, '')) in ('admin', 'super_admin')
    );
$$;

create or replace function public.rydo_is_assigned_driver(p_route_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.rydo_is_active_user()
    and exists (
      select 1
      from public.bus_routes r
      where upper(trim(r.code)) = upper(trim(coalesce(p_route_code, '')))
        and r.driver_id = auth.uid()
    );
$$;

create or replace function public.rydo_has_active_trip(p_route_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.bus_trips t
    where upper(trim(t.route_code)) = upper(trim(coalesce(p_route_code, '')))
      and t.status = 'active'
  );
$$;

revoke all on function public.rydo_is_active_user() from public;
revoke all on function public.rydo_is_active_admin() from public;
revoke all on function public.rydo_is_assigned_driver(text) from public;
revoke all on function public.rydo_has_active_trip(text) from public;
grant execute on function public.rydo_is_active_user() to authenticated, service_role;
grant execute on function public.rydo_is_active_admin() to authenticated, service_role;
grant execute on function public.rydo_is_assigned_driver(text) to authenticated, service_role;
grant execute on function public.rydo_has_active_trip(text) to authenticated, service_role;

-- 2. Ensure table-level grants exist for authenticated upsert (SELECT + INSERT + UPDATE + DELETE)
alter table public.bus_locations enable row level security;
alter table public.bus_trips enable row level security;

revoke all on public.bus_locations from anon;
revoke all on public.bus_trips from anon;
grant select, insert, update, delete on public.bus_locations to authenticated;
grant select, insert, update on public.bus_trips to authenticated;
grant all on public.bus_locations to service_role;
grant all on public.bus_trips to service_role;

-- 3. Remove all stale/overlapping policies on bus_locations from 002, 010, and 014
drop policy if exists "bus_locations_select_all" on public.bus_locations;
drop policy if exists "bus_locations_select_active_trip" on public.bus_locations;
drop policy if exists "bus_locations_driver_write" on public.bus_locations;
drop policy if exists "bus_locations_assigned_driver_write" on public.bus_locations;
drop policy if exists "bus_locations_driver_insert" on public.bus_locations;
drop policy if exists "bus_locations_driver_update" on public.bus_locations;
drop policy if exists "bus_locations_driver_delete" on public.bus_locations;
drop policy if exists "bus_locations_write_driver" on public.bus_locations;
drop policy if exists "bus_locations_insert_assigned_driver" on public.bus_locations;
drop policy if exists "bus_locations_update_assigned_driver" on public.bus_locations;
drop policy if exists "bus_locations_delete_assigned_driver" on public.bus_locations;

-- 4. Clean strict policies for bus_locations
create policy "bus_locations_select_active_trip"
  on public.bus_locations
  for select
  to authenticated
  using (
    public.rydo_is_active_user()
    and (
      public.rydo_has_active_trip(route_code)
      or public.rydo_is_assigned_driver(route_code)
      or public.rydo_is_active_admin()
    )
  );

create policy "bus_locations_insert_assigned_driver"
  on public.bus_locations
  for insert
  to authenticated
  with check (
    public.rydo_is_assigned_driver(route_code)
    or public.rydo_is_active_admin()
  );

create policy "bus_locations_update_assigned_driver"
  on public.bus_locations
  for update
  to authenticated
  using (
    public.rydo_is_assigned_driver(route_code)
    or public.rydo_is_active_admin()
  )
  with check (
    public.rydo_is_assigned_driver(route_code)
    or public.rydo_is_active_admin()
  );

create policy "bus_locations_delete_assigned_driver"
  on public.bus_locations
  for delete
  to authenticated
  using (
    public.rydo_is_assigned_driver(route_code)
    or public.rydo_is_active_admin()
  );

-- 5. Ensure bus_trips policies also support assigned driver + admin/super_admin cleanly
drop policy if exists "bus_trips_select_all" on public.bus_trips;
drop policy if exists "bus_trips_select_active" on public.bus_trips;
drop policy if exists "bus_trips_insert_driver" on public.bus_trips;
drop policy if exists "bus_trips_update_driver" on public.bus_trips;
drop policy if exists "bus_trips_insert_assigned_driver" on public.bus_trips;
drop policy if exists "bus_trips_update_assigned_driver" on public.bus_trips;
drop policy if exists "bus_trips_delete_admin" on public.bus_trips;

create policy "bus_trips_select_active"
  on public.bus_trips
  for select
  to authenticated
  using (public.rydo_is_active_user());

create policy "bus_trips_insert_assigned_driver"
  on public.bus_trips
  for insert
  to authenticated
  with check (
    (public.rydo_is_assigned_driver(route_code) and driver_id = auth.uid())
    or public.rydo_is_active_admin()
  );

create policy "bus_trips_update_assigned_driver"
  on public.bus_trips
  for update
  to authenticated
  using (
    (public.rydo_is_assigned_driver(route_code) and driver_id = auth.uid())
    or public.rydo_is_active_admin()
  )
  with check (
    (public.rydo_is_assigned_driver(route_code) and driver_id = auth.uid())
    or public.rydo_is_active_admin()
  );

create policy "bus_trips_delete_admin"
  on public.bus_trips
  for delete
  to authenticated
  using (public.rydo_is_active_admin());

notify pgrst, 'reload schema';

-- Optional verification query (run separately to confirm who is assigned to each bus):
-- select r.code, r.name, r.driver_id, r.driver_name, u.email, p.role
-- from public.bus_routes r
-- left join public.profiles p on p.id = r.driver_id
-- left join auth.users u on u.id = r.driver_id;
