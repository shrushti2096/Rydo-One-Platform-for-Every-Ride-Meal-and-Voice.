-- ============================================================================
-- 017_departure_alerts_and_live_counts.sql
-- Rydo Bus Departure Alerts & Dynamic "I'm Coming" Counts:
--   1. Updates rydo_emit_trip_start_notification() with clear source ->
--      destination departure messages for Students, Bus Coordinator & Warden:
--        - College -> Hostel (to_hostel):
--            "Bus has departed from College, heading to Hostel"
--        - Hostel -> College (to_college):
--            "Bus has departed from Hostel, heading to College"
--   2. Updates get_bus_stop_counts() so active students can ALSO view
--      anonymous aggregate "I'm coming" counts alongside drivers,
--      bus coordinators, wardens, and admins. Zero PII is ever returned.
--      Also enforces deactivated_users check for every caller.
--   3. Ensures trip_notifications SELECT policy allows all active users
--      and keeps Realtime publication registered.
-- ============================================================================

-- 1. Clear source -> destination departure alert trigger
create or replace function public.rydo_emit_trip_start_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text;
  v_body text;
  v_route_name text;
begin
  if new.status <> 'active' then
    return new;
  end if;

  select coalesce(nullif(trim(name), ''), code)
    into v_route_name
    from public.bus_routes
   where code = new.route_code;

  if new.direction = 'to_hostel' then
    v_title := 'Bus has departed from College, heading to Hostel';
    v_body := coalesce(v_route_name, new.route_code)
      || ' departed from College and is reaching the Hostel. Live GPS location is now active.';
  elsif new.direction = 'to_college' then
    v_title := 'Bus has departed from Hostel, heading to College';
    v_body := coalesce(v_route_name, new.route_code)
      || ' departed from Hostel and is heading to College. Live GPS location is now active.';
  else
    v_title := 'Bus has departed';
    v_body := coalesce(v_route_name, new.route_code)
      || ' is now sharing live GPS location.';
  end if;

  insert into public.trip_notifications (trip_id, route_code, direction, title, body)
  values (
    new.id,
    new.route_code,
    new.direction,
    v_title,
    v_body
  )
  on conflict (trip_id) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_bus_trips_notify_start on public.bus_trips;
create trigger trg_bus_trips_notify_start
  after insert on public.bus_trips
  for each row
  execute function public.rydo_emit_trip_start_notification();

-- 2. Dynamic aggregate "I'm coming" counts for students, drivers,
--    bus coordinators, wardens, and admins (NO PII returned).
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

  if exists (
    select 1
    from public.deactivated_users d
    where d.user_id = v_uid
  ) then
    raise exception 'Account is deactivated';
  end if;

  select lower(coalesce(p.role, ''))
    into v_role
  from public.profiles p
  where p.id = v_uid;

  if v_role not in ('student', 'driver', 'admin', 'super_admin', 'coordinator', 'bus_coordinator', 'warden') then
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

-- 3. Ensure active students, coordinators, wardens, drivers & admins can read alerts
drop policy if exists "trip_notifications_select_active" on public.trip_notifications;
create policy "trip_notifications_select_active"
  on public.trip_notifications
  for select
  to authenticated
  using (public.rydo_is_active_user());

do $$
begin
  alter publication supabase_realtime add table public.trip_notifications;
exception
  when duplicate_object or undefined_object then null;
end $$;

notify pgrst, 'reload schema';
