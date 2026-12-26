-- 001_tables.sql
-- Smart Hostel bus tracking tables (does not modify existing public.profiles).

create table if not exists public.bus_routes (
  code text primary key,
  name text not null,
  capacity integer not null default 40 check (capacity > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.bus_stops (
  route_code text not null references public.bus_routes(code) on delete cascade,
  stop_order integer not null check (stop_order > 0),
  name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  primary key (route_code, stop_order)
);

create table if not exists public.bus_locations (
  route_code text primary key,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  updated_at timestamptz not null default now()
);

create table if not exists public.boarding_requests (
  id uuid primary key default gen_random_uuid(),
  route_code text not null,
  stop_order integer not null,
  stop_name text not null,
  student_id uuid references auth.users(id) on delete set null,
  student_email text,
  created_at timestamptz not null default now()
);
