-- ============================================================================
-- 014_bus_tracking_eta_push.sql
-- Rydo Bus Tracking Upgrade:
--   1. College & Hostel endpoint coordinates on bus_routes (NEVER guessed;
--      nullable until Admin selects them on the map and explicitly confirms)
--   2. Trip direction, duration_seconds, start_hour_ist (Asia/Kolkata), and
--      actual_distance_m on bus_trips for time-of-day ETA improvement
--   3. bus_eta_cache (server-computed ORS or labelled rough estimate, cached
--      once per bus so students never call ORS directly)
--   4. trip_notifications (in-app Realtime alerts when a trip starts)
--   5. push_subscriptions (Web Push endpoints, private per user)
--   6. Tightened RLS: active logged-in users only; bus_locations &
--      bus_eta_cache readable ONLY during an active trip (or by assigned
--      driver/admin); only the assigned active driver can start/update/end
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Ensure deactivated_users exists (idempotent safety)
-- ---------------------------------------------------------------------------
create table if not exists public.deactivated_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  reason text,
  deactivated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.deactivated_users enable row level security;

-- ---------------------------------------------------------------------------
-- 2. Security helper functions (read-only, stable, SECURITY DEFINER)
-- ---------------------------------------------------------------------------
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
      where r.code = p_route_code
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
    where t.route_code = p_route_code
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

-- ---------------------------------------------------------------------------
-- 3. College & Hostel endpoints on bus_routes (no guessed coordinates!)
-- ---------------------------------------------------------------------------
alter table public.bus_routes
  add column if not exists college_name text
    default 'Pimpri Chinchwad College of Engineering and Research, Laxmi Nagar Road, Ravet, Haveli, Pune',
  add column if not exists college_lat double precision,
  add column if not exists college_lng double precision,
  add column if not exists college_confirmed boolean not null default false,
  add column if not exists college_confirmed_at timestamptz,
  add column if not exists college_confirmed_by uuid references auth.users (id) on delete set null,
  add column if not exists hostel_name text
    default 'PCET Residential Facility Hostel, Dharmraj Chowk, DY Patil Road, near Akurdi Railway Station, Pune',
  add column if not exists hostel_lat double precision,
  add column if not exists hostel_lng double precision,
  add column if not exists hostel_confirmed boolean not null default false,
  add column if not exists hostel_confirmed_at timestamptz,
  add column if not exists hostel_confirmed_by uuid references auth.users (id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'bus_routes_college_coords_valid'
  ) then
    alter table public.bus_routes
      add constraint bus_routes_college_coords_valid check (
        (college_lat is null and college_lng is null and not college_confirmed)
        or (
          college_lat is not null and college_lng is not null
          and college_lat between -90 and 90
          and college_lng between -180 and 180
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'bus_routes_hostel_coords_valid'
  ) then
    alter table public.bus_routes
      add constraint bus_routes_hostel_coords_valid check (
        (hostel_lat is null and hostel_lng is null and not hostel_confirmed)
        or (
          hostel_lat is not null and hostel_lng is not null
          and hostel_lat between -90 and 90
          and hostel_lng between -180 and 180
        )
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Trip direction & duration history on bus_trips
-- ---------------------------------------------------------------------------
alter table public.bus_trips
  add column if not exists direction text,
  add column if not exists duration_seconds integer,
  add column if not exists start_hour_ist integer,
  add column if not exists actual_distance_m double precision;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'bus_trips_direction_check'
  ) then
    alter table public.bus_trips
      add constraint bus_trips_direction_check check (
        direction is null or direction in ('to_college', 'to_hostel')
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'bus_trips_duration_nonneg'
  ) then
    alter table public.bus_trips
      add constraint bus_trips_duration_nonneg check (
        duration_seconds is null or duration_seconds >= 0
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'bus_trips_start_hour_ist_valid'
  ) then
    alter table public.bus_trips
      add constraint bus_trips_start_hour_ist_valid check (
        start_hour_ist is null or (start_hour_ist between 0 and 23)
      );
  end if;
end $$;

create index if not exists bus_trips_history_lookup_idx
  on public.bus_trips (route_code, direction, start_hour_ist)
  where status = 'ended' and duration_seconds is not null;

-- Compute start_hour_ist (Asia/Kolkata) on start and duration_seconds on end
create or replace function public.rydo_bus_trip_metrics_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.started_at := coalesce(new.started_at, now());
    new.start_hour_ist := extract(hour from new.started_at at time zone 'Asia/Kolkata')::integer;
  elsif tg_op = 'UPDATE' then
    if new.start_hour_ist is null and new.started_at is not null then
      new.start_hour_ist := extract(hour from new.started_at at time zone 'Asia/Kolkata')::integer;
    end if;

    if new.status = 'ended' and (old.status is distinct from 'ended' or new.duration_seconds is null) then
      new.ended_at := coalesce(new.ended_at, now());
      new.duration_seconds := greatest(
        0,
        floor(extract(epoch from (new.ended_at - coalesce(new.started_at, now()))))::integer
      );
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_bus_trips_metrics on public.bus_trips;
create trigger trg_bus_trips_metrics
  before insert or update on public.bus_trips
  for each row
  execute function public.rydo_bus_trip_metrics_trg();

-- ---------------------------------------------------------------------------
-- 5. bus_eta_cache — one cached ETA payload per bus route (server-written)
-- ---------------------------------------------------------------------------
create table if not exists public.bus_eta_cache (
  route_code text primary key references public.bus_routes (code) on delete cascade,
  trip_id uuid references public.bus_trips (id) on delete set null,
  direction text check (direction is null or direction in ('to_college', 'to_hostel')),
  distance_m double precision not null default 0 check (distance_m >= 0),
  duration_s integer not null default 0 check (duration_s >= 0),
  eta_at timestamptz,
  stop_etas jsonb not null default '{}'::jsonb,
  route_geometry jsonb not null default '[]'::jsonb,
  source text not null default 'estimate' check (source in ('ors', 'estimate')),
  note text,
  computed_at timestamptz not null default now()
);

alter table public.bus_eta_cache enable row level security;

-- ---------------------------------------------------------------------------
-- 6. trip_notifications — in-app Realtime alerts when a trip starts
-- ---------------------------------------------------------------------------
create table if not exists public.trip_notifications (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.bus_trips (id) on delete cascade,
  route_code text not null references public.bus_routes (code) on delete cascade,
  direction text check (direction is null or direction in ('to_college', 'to_hostel')),
  title text not null,
  body text not null,
  push_sent_at timestamptz,
  push_sent_count integer not null default 0,
  push_failed_count integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.trip_notifications
  add column if not exists push_sent_at timestamptz,
  add column if not exists push_sent_count integer not null default 0,
  add column if not exists push_failed_count integer not null default 0;

create index if not exists trip_notifications_created_idx
  on public.trip_notifications (created_at desc);

alter table public.trip_notifications enable row level security;

-- Automatically emit in-app Realtime notification whenever a new trip starts
create or replace function public.rydo_emit_trip_start_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_label text;
  v_route_name text;
begin
  if new.status <> 'active' then
    return new;
  end if;

  select coalesce(nullif(trim(name), ''), code)
    into v_route_name
    from public.bus_routes
   where code = new.route_code;

  if new.direction = 'to_college' then
    v_label := 'Bus has started towards College';
  elsif new.direction = 'to_hostel' then
    v_label := 'Bus has started towards Hostel';
  else
    v_label := 'Bus trip has started';
  end if;

  insert into public.trip_notifications (trip_id, route_code, direction, title, body)
  values (
    new.id,
    new.route_code,
    new.direction,
    v_label,
    coalesce(v_route_name, new.route_code) || ' is now sharing live GPS location.'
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

-- ---------------------------------------------------------------------------
-- 7. push_subscriptions — Web Push endpoints, private per user
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 8. Tighten RLS policies
-- ---------------------------------------------------------------------------

-- bus_locations: ONLY logged-in active users, ONLY during an active trip
-- (assigned driver or admin can also see their own route)
drop policy if exists "bus_locations_select_all" on public.bus_locations;
drop policy if exists "bus_locations_select_active_trip" on public.bus_locations;
drop policy if exists "bus_locations_driver_insert" on public.bus_locations;
drop policy if exists "bus_locations_driver_update" on public.bus_locations;
drop policy if exists "bus_locations_driver_delete" on public.bus_locations;
drop policy if exists "bus_locations_write_driver" on public.bus_locations;
drop policy if exists "bus_locations_insert_assigned_driver" on public.bus_locations;
drop policy if exists "bus_locations_update_assigned_driver" on public.bus_locations;
drop policy if exists "bus_locations_delete_assigned_driver" on public.bus_locations;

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

-- bus_trips: active users can read; ONLY assigned active driver (or admin)
-- can start, update or end a trip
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

-- bus_eta_cache: read-only for active users during an active trip;
-- writes allowed ONLY via Edge Function (service_role)
drop policy if exists "bus_eta_cache_select_active_trip" on public.bus_eta_cache;
create policy "bus_eta_cache_select_active_trip"
  on public.bus_eta_cache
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

revoke insert, update, delete on public.bus_eta_cache from anon, authenticated;
grant select on public.bus_eta_cache to authenticated;
grant all on public.bus_eta_cache to service_role;

-- trip_notifications: active users can read; writes only via trigger / service_role
drop policy if exists "trip_notifications_select_active" on public.trip_notifications;
create policy "trip_notifications_select_active"
  on public.trip_notifications
  for select
  to authenticated
  using (public.rydo_is_active_user());

revoke insert, update, delete on public.trip_notifications from anon, authenticated;
grant select on public.trip_notifications to authenticated;
grant all on public.trip_notifications to service_role;

-- push_subscriptions: users manage ONLY their own subscriptions
drop policy if exists "push_subscriptions_own_select" on public.push_subscriptions;
drop policy if exists "push_subscriptions_own_insert" on public.push_subscriptions;
drop policy if exists "push_subscriptions_own_update" on public.push_subscriptions;
drop policy if exists "push_subscriptions_own_delete" on public.push_subscriptions;

create policy "push_subscriptions_own_select"
  on public.push_subscriptions
  for select
  to authenticated
  using (public.rydo_is_active_user() and user_id = auth.uid());

create policy "push_subscriptions_own_insert"
  on public.push_subscriptions
  for insert
  to authenticated
  with check (public.rydo_is_active_user() and user_id = auth.uid());

create policy "push_subscriptions_own_update"
  on public.push_subscriptions
  for update
  to authenticated
  using (public.rydo_is_active_user() and user_id = auth.uid())
  with check (public.rydo_is_active_user() and user_id = auth.uid());

create policy "push_subscriptions_own_delete"
  on public.push_subscriptions
  for delete
  to authenticated
  using (public.rydo_is_active_user() and user_id = auth.uid());

revoke all on public.push_subscriptions from anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

-- Explicit anon lockdown on sensitive live tracking tables
revoke all on public.bus_locations from anon;
revoke all on public.bus_trips from anon;
revoke all on public.bus_eta_cache from anon;
revoke all on public.trip_notifications from anon;

-- ---------------------------------------------------------------------------
-- 9. Historical time-of-day duration average RPC (for improving estimates)
-- ---------------------------------------------------------------------------
create or replace function public.get_historical_trip_avg_seconds(
  p_route_code text,
  p_direction text,
  p_hour_ist integer
)
returns table (
  avg_duration_s integer,
  sample_count integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_avg double precision;
  v_cnt integer;
begin
  -- First try similar time of day (±1 hour IST) with valid durations (60s..7200s)
  select avg(t.duration_seconds), count(*)::integer
    into v_avg, v_cnt
    from public.bus_trips t
   where t.route_code = p_route_code
     and t.direction = p_direction
     and t.status = 'ended'
     and t.duration_seconds between 60 and 7200
     and (
       t.start_hour_ist = p_hour_ist
       or t.start_hour_ist = (p_hour_ist + 23) % 24
       or t.start_hour_ist = (p_hour_ist + 1) % 24
     );

  if coalesce(v_cnt, 0) >= 3 then
    return query select round(v_avg)::integer, v_cnt;
    return;
  end if;

  -- Fallback to all completed trips on this route & direction
  select avg(t.duration_seconds), count(*)::integer
    into v_avg, v_cnt
    from public.bus_trips t
   where t.route_code = p_route_code
     and t.direction = p_direction
     and t.status = 'ended'
     and t.duration_seconds between 60 and 7200;

  return query select
    case when v_avg is null then null else round(v_avg)::integer end,
    coalesce(v_cnt, 0);
end;
$$;

revoke all on function public.get_historical_trip_avg_seconds(text, text, integer) from public;
grant execute on function public.get_historical_trip_avg_seconds(text, text, integer) to service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 10. Realtime publication registration (safe & idempotent)
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.bus_eta_cache;
exception
  when duplicate_object or undefined_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.trip_notifications;
exception
  when duplicate_object or undefined_object then null;
end $$;

notify pgrst, 'reload schema';
