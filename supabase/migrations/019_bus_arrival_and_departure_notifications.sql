-- ============================================================================
-- 019_bus_arrival_and_departure_notifications.sql
-- Enables BOTH "Bus departed" AND "Bus arrived" real-time & Web Push alerts
-- for ALL active Students, Bus Coordinators, and Wardens.
--
-- Changes:
--   1. Adds event_type ('departed' | 'arrived') to public.trip_notifications
--      and replaces UNIQUE(trip_id) with UNIQUE(trip_id, event_type).
--   2. Updates rydo_emit_trip_start_notification() to store event_type='departed'.
--   3. Adds rydo_emit_trip_arrival_notification() trigger on bus_trips UPDATE
--      (active -> ended) to store event_type='arrived' automatically.
--   4. Keeps trip_notifications readable by all active authenticated users and
--      registered in supabase_realtime.
-- ============================================================================

-- 1. Add event_type column and move uniqueness from (trip_id) to (trip_id, event_type)
alter table public.trip_notifications
  add column if not exists event_type text not null default 'departed';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'trip_notifications_event_type_check'
  ) then
    alter table public.trip_notifications
      add constraint trip_notifications_event_type_check
      check (event_type in ('departed', 'arrived'));
  end if;
end $$;

-- Drop the original single-column unique constraint on trip_id (if present)
do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'trip_notifications'
      and c.contype = 'u'
      and array_length(c.conkey, 1) = 1
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = t.oid
          and a.attnum = c.conkey[1]
          and a.attname = 'trip_id'
      )
  loop
    execute format('alter table public.trip_notifications drop constraint %I', v_conname);
  end loop;
end $$;

-- Also ensure push tracking columns exist (idempotent safety from 015)
alter table public.trip_notifications
  add column if not exists push_sent_at timestamptz,
  add column if not exists push_sent_count integer not null default 0,
  add column if not exists push_failed_count integer not null default 0;

create unique index if not exists trip_notifications_trip_event_uidx
  on public.trip_notifications (trip_id, event_type);

create index if not exists trip_notifications_event_created_idx
  on public.trip_notifications (event_type, created_at desc);

-- 2. Departure alert trigger (AFTER INSERT on bus_trips when status = 'active')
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
      || ' departed from College and is heading to the Hostel. Live GPS location is now active.';
  elsif new.direction = 'to_college' then
    v_title := 'Bus has departed from Hostel, heading to College';
    v_body := coalesce(v_route_name, new.route_code)
      || ' departed from Hostel and is heading to College. Live GPS location is now active.';
  else
    v_title := 'Bus has departed';
    v_body := coalesce(v_route_name, new.route_code)
      || ' is now sharing live GPS location.';
  end if;

  insert into public.trip_notifications (trip_id, event_type, route_code, direction, title, body)
  values (
    new.id,
    'departed',
    new.route_code,
    new.direction,
    v_title,
    v_body
  )
  on conflict (trip_id, event_type) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_bus_trips_notify_start on public.bus_trips;
create trigger trg_bus_trips_notify_start
  after insert on public.bus_trips
  for each row
  execute function public.rydo_emit_trip_start_notification();

-- 3. Arrival alert trigger (AFTER UPDATE on bus_trips when active -> ended)
create or replace function public.rydo_emit_trip_arrival_notification()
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
  if old.status <> 'active' or new.status <> 'ended' then
    return new;
  end if;

  select coalesce(nullif(trim(name), ''), code)
    into v_route_name
    from public.bus_routes
   where code = new.route_code;

  if new.direction = 'to_hostel' then
    v_title := 'Bus has arrived at Hostel';
    v_body := coalesce(v_route_name, new.route_code)
      || ' has arrived at the Hostel. Trip completed.';
  elsif new.direction = 'to_college' then
    v_title := 'Bus has arrived at College';
    v_body := coalesce(v_route_name, new.route_code)
      || ' has arrived at College. Trip completed.';
  else
    v_title := 'Bus has arrived';
    v_body := coalesce(v_route_name, new.route_code)
      || ' has arrived at its destination. Trip completed.';
  end if;

  insert into public.trip_notifications (trip_id, event_type, route_code, direction, title, body)
  values (
    new.id,
    'arrived',
    new.route_code,
    new.direction,
    v_title,
    v_body
  )
  on conflict (trip_id, event_type) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_bus_trips_notify_arrival on public.bus_trips;
create trigger trg_bus_trips_notify_arrival
  after update on public.bus_trips
  for each row
  execute function public.rydo_emit_trip_arrival_notification();

-- 4. RLS & Realtime publication (all active students, coordinators, wardens, drivers & admins can read)
alter table public.trip_notifications enable row level security;

drop policy if exists "trip_notifications_select_active" on public.trip_notifications;
create policy "trip_notifications_select_active"
  on public.trip_notifications
  for select
  to authenticated
  using (public.rydo_is_active_user());

revoke insert, update, delete on public.trip_notifications from anon, authenticated;
revoke all on public.trip_notifications from anon;
grant select on public.trip_notifications to authenticated;
grant all on public.trip_notifications to service_role;

do $$
begin
  alter publication supabase_realtime add table public.trip_notifications;
exception
  when duplicate_object or undefined_object then null;
end $$;

notify pgrst, 'reload schema';
