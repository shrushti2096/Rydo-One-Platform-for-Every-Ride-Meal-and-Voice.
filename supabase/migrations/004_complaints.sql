-- 004_complaints.sql
-- Smart Hostel anonymous complaints & replies schema with strict Row Level Security.
-- Privacy guarantees:
--   1. NO user_id, student_id, email, or full_name columns exist anywhere on complaints or replies.
--   2. ONLY tracking_code_hash (SHA-256 hex) is stored; plaintext secret codes are never stored.
--   3. Direct client INSERT into public.complaints is disabled; use the submit-complaint Edge Function.
--   4. Public complaints require approved = true AND is_public = true AND is_sensitive = false.
--   5. Sensitive complaints (is_sensitive = true) are visible ONLY to wardens (and writer via track-complaint Edge Function).
--   6. Wardens manage Room & Other (+ sensitive). Bus & Mess are strictly VIEW ONLY for wardens.
-- Does NOT modify existing public.profiles.

create extension if not exists pgcrypto;

-- Helper: return normalized role of the current authenticated user.
create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select lower(coalesce(p.role, ''))
  from public.profiles p
  where p.id = auth.uid()
  limit 1;
$$;

-- Helper: classify Bus / Transport category.
create or replace function public.is_bus_category(cat text)
returns boolean
language sql
immutable
as $$
  select coalesce(cat, '') ~* '\m(bus|transport|shuttle)\M';
$$;

-- Helper: classify Mess / Food category.
create or replace function public.is_mess_category(cat text)
returns boolean
language sql
immutable
as $$
  select coalesce(cat, '') ~* '\m(mess|food|dining|canteen|meal)\M';
$$;

-- Helper: Room & Other = anything outside Bus and Mess.
create or replace function public.is_room_or_other_category(cat text)
returns boolean
language sql
immutable
as $$
  select not (public.is_bus_category(cat) or public.is_mess_category(cat));
$$;

-- Anonymous complaints table (strictly NO user identifiers).
create table if not exists public.complaints (
  id uuid primary key default gen_random_uuid(),
  tracking_code_hash text unique not null,
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text not null check (char_length(trim(description)) between 3 and 2000),
  category text not null default 'Safety / Other',
  priority text not null default 'normal' check (priority in ('normal', 'urgent')),
  location text check (location is null or char_length(location) <= 120),
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'resolved', 'escalated')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1500),
  is_public boolean not null default false,
  approved boolean,
  is_sensitive boolean not null default false,
  rejection_reason text check (rejection_reason is null or char_length(rejection_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Safety invariant: sensitive complaints can never be marked public or approved.
  constraint sensitive_cannot_be_public check (
    not (is_sensitive = true and (is_public = true or approved = true))
  )
);

-- Safe idempotent upgrades if an older public.complaints table already existed.
alter table public.complaints add column if not exists tracking_code_hash text;
alter table public.complaints add column if not exists is_public boolean not null default false;
alter table public.complaints add column if not exists approved boolean;
alter table public.complaints add column if not exists is_sensitive boolean not null default false;
alter table public.complaints add column if not exists rejection_reason text;
alter table public.complaints add column if not exists updated_at timestamptz not null default now();

-- Backfill hash if an older plaintext tracking_code column existed, then drop plaintext column.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'complaints'
      and column_name = 'tracking_code'
  ) then
    update public.complaints
    set tracking_code_hash = encode(sha256(convert_to(upper(trim(tracking_code)), 'UTF8')), 'hex')
    where tracking_code_hash is null and tracking_code is not null;

    alter table public.complaints drop column tracking_code;
  end if;
end $$;

create unique index if not exists complaints_tracking_code_hash_key
  on public.complaints (tracking_code_hash)
  where tracking_code_hash is not null;

-- Keep updated_at current on every modification.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_complaints_updated_at on public.complaints;
create trigger trg_complaints_updated_at
  before update on public.complaints
  for each row
  execute function public.touch_updated_at();

-- Official role-only replies (strictly NO responder user_id, name, or email).
create table if not exists public.complaint_replies (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  responder_role text not null check (responder_role in ('warden', 'coordinator', 'mess', 'driver', 'admin')),
  message text not null check (char_length(trim(message)) between 1 and 1500),
  created_at timestamptz not null default now()
);

create index if not exists complaint_replies_complaint_id_idx
  on public.complaint_replies (complaint_id, created_at);

-- Prevent ANY client role (including wardens/admins) from reading tracking_code_hash.
revoke all on table public.complaints from anon;
revoke all on table public.complaints from authenticated;
grant select (
  id, title, description, category, priority, location, status,
  resolution_note, is_public, approved, is_sensitive, rejection_reason,
  created_at, updated_at
) on table public.complaints to authenticated;
grant update (
  status, resolution_note, is_public, approved, rejection_reason, updated_at
) on table public.complaints to authenticated;

revoke all on table public.complaint_replies from anon;
revoke all on table public.complaint_replies from authenticated;
grant select, insert on table public.complaint_replies to authenticated;

-- Enable Row Level Security.
alter table public.complaints enable row level security;
alter table public.complaint_replies enable row level security;

-- Drop any older permissive policies.
drop policy if exists "complaints_insert_public" on public.complaints;
drop policy if exists "complaints_select_policy" on public.complaints;
drop policy if exists "complaints_staff_update" on public.complaints;
drop policy if exists "complaints_select_authenticated" on public.complaints;
drop policy if exists "complaints_warden_update" on public.complaints;
drop policy if exists "complaints_coordinator_update" on public.complaints;
drop policy if exists "complaints_mess_update" on public.complaints;
drop policy if exists "complaints_driver_update" on public.complaints;

-- NOTE: No INSERT policy for anon/authenticated on public.complaints.
-- Submissions MUST go through the submit-complaint Edge Function (service role).

-- SELECT policies on public.complaints:
create policy "complaints_select_authenticated"
  on public.complaints for select
  to authenticated
  using (
    -- 1. Anyone signed in can read APPROVED, PUBLIC, NON-SENSITIVE complaints (Complaint Board).
    (
      is_sensitive = false
      and is_public = true
      and approved = true
    )
    -- 2. Sensitive complaints are visible ONLY to the warden (and to writer via track-complaint Edge Function).
    or (
      is_sensitive = true
      and public.current_app_role() = 'warden'
    )
    -- 3. Warden can read all Room & Other complaints (pending, approved, rejected, or sensitive).
    --    Bus & Mess are only readable by warden when approved & public (rule 1 above).
    or (
      public.current_app_role() = 'warden'
      and public.is_room_or_other_category(category)
    )
    -- 4. Coordinator handles non-sensitive Room & Other complaints.
    or (
      is_sensitive = false
      and public.current_app_role() = 'coordinator'
      and public.is_room_or_other_category(category)
    )
    -- 5. Mess staff handle non-sensitive Mess complaints.
    or (
      is_sensitive = false
      and public.current_app_role() in ('mess', 'mess_staff')
      and public.is_mess_category(category)
    )
    -- 6. Drivers handle non-sensitive Bus complaints.
    or (
      is_sensitive = false
      and public.current_app_role() = 'driver'
      and public.is_bus_category(category)
    )
    -- 7. Admins can view non-sensitive complaints only (sensitive remains warden-only).
    or (
      is_sensitive = false
      and public.current_app_role() = 'admin'
    )
  );

-- UPDATE policies on public.complaints:
-- Warden: ONLY Room & Other or Sensitive. Bus & Mess are strictly VIEW ONLY.
create policy "complaints_warden_update"
  on public.complaints for update
  to authenticated
  using (
    public.current_app_role() = 'warden'
    and (is_sensitive = true or public.is_room_or_other_category(category))
  )
  with check (
    public.current_app_role() = 'warden'
    and (is_sensitive = true or public.is_room_or_other_category(category))
    -- Sensitive complaints can never be published publicly.
    and (is_sensitive = false or (is_public = false and approved is distinct from true))
  );

create policy "complaints_coordinator_update"
  on public.complaints for update
  to authenticated
  using (
    public.current_app_role() = 'coordinator'
    and is_sensitive = false
    and public.is_room_or_other_category(category)
  )
  with check (
    public.current_app_role() = 'coordinator'
    and is_sensitive = false
    and public.is_room_or_other_category(category)
  );

create policy "complaints_mess_update"
  on public.complaints for update
  to authenticated
  using (
    public.current_app_role() in ('mess', 'mess_staff')
    and is_sensitive = false
    and public.is_mess_category(category)
  )
  with check (
    public.current_app_role() in ('mess', 'mess_staff')
    and is_sensitive = false
    and public.is_mess_category(category)
  );

create policy "complaints_driver_update"
  on public.complaints for update
  to authenticated
  using (
    public.current_app_role() = 'driver'
    and is_sensitive = false
    and public.is_bus_category(category)
  )
  with check (
    public.current_app_role() = 'driver'
    and is_sensitive = false
    and public.is_bus_category(category)
  );

-- Policies on public.complaint_replies:
drop policy if exists "complaint_replies_select" on public.complaint_replies;
drop policy if exists "complaint_replies_staff_insert" on public.complaint_replies;
drop policy if exists "complaint_replies_warden_insert" on public.complaint_replies;
drop policy if exists "complaint_replies_coordinator_insert" on public.complaint_replies;
drop policy if exists "complaint_replies_mess_insert" on public.complaint_replies;
drop policy if exists "complaint_replies_driver_insert" on public.complaint_replies;

-- SELECT mirrors parent complaint visibility automatically via RLS.
create policy "complaint_replies_select"
  on public.complaint_replies for select
  to authenticated
  using (
    exists (
      select 1 from public.complaints c
      where c.id = complaint_id
    )
  );

-- INSERT: Warden can reply ONLY to Room & Other or Sensitive complaints (not Bus or Mess).
create policy "complaint_replies_warden_insert"
  on public.complaint_replies for insert
  to authenticated
  with check (
    public.current_app_role() = 'warden'
    and responder_role = 'warden'
    and exists (
      select 1 from public.complaints c
      where c.id = complaint_id
        and (c.is_sensitive = true or public.is_room_or_other_category(c.category))
    )
  );

create policy "complaint_replies_coordinator_insert"
  on public.complaint_replies for insert
  to authenticated
  with check (
    public.current_app_role() = 'coordinator'
    and responder_role = 'coordinator'
    and exists (
      select 1 from public.complaints c
      where c.id = complaint_id
        and c.is_sensitive = false
        and public.is_room_or_other_category(c.category)
    )
  );

create policy "complaint_replies_mess_insert"
  on public.complaint_replies for insert
  to authenticated
  with check (
    public.current_app_role() in ('mess', 'mess_staff')
    and responder_role = 'mess'
    and exists (
      select 1 from public.complaints c
      where c.id = complaint_id
        and c.is_sensitive = false
        and public.is_mess_category(c.category)
    )
  );

create policy "complaint_replies_driver_insert"
  on public.complaint_replies for insert
  to authenticated
  with check (
    public.current_app_role() = 'driver'
    and responder_role = 'driver'
    and exists (
      select 1 from public.complaints c
      where c.id = complaint_id
        and c.is_sensitive = false
        and public.is_bus_category(c.category)
    )
  );

-- Enable Supabase Realtime cleanly.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'complaints'
  ) then
    alter publication supabase_realtime add table public.complaints;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'complaint_replies'
  ) then
    alter publication supabase_realtime add table public.complaint_replies;
  end if;
end $$;
