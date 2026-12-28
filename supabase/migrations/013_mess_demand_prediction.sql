-- 013_mess_demand_prediction.sql (standalone & idempotent)
-- Adds Mess Demand Prediction reusing existing public.dishes and public.mess_menu.
-- Does NOT modify public.profiles, public.dishes, public.mess_menu, or public.dish_votes.
--
-- Security:
--   - Students can SELECT / INSERT / UPDATE ONLY their own meal_responses rows.
--   - Mess staff see totals ONLY via get_meal_demand_totals() (no student IDs/names).
--   - Meal RSVP cutoff is enforced in PostgreSQL using Asia/Kolkata time.
--   - Sample data is strictly separated via is_sample boolean (default false).

create extension if not exists pgcrypto;

-- Ensure deactivated_users exists so active-status checks work even if 008 wasn't run.
create table if not exists public.deactivated_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text,
  deactivated_at timestamptz not null default now()
);
alter table public.deactivated_users enable row level security;

-- Helper: check whether current user is active mess staff / admin.
create or replace function public.is_active_mess_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    auth.uid() is not null
    and not exists (
      select 1 from public.deactivated_users d
      where d.user_id = auth.uid()
    )
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and lower(p.role) in ('mess', 'mess_staff', 'admin', 'warden')
    );
$$;

revoke all on function public.is_active_mess_staff() from public, anon;
grant execute on function public.is_active_mess_staff() to authenticated;

-- ============================================================================
-- 1. SETTINGS & PER-MEAL OVERRIDES
-- ============================================================================

create table if not exists public.mess_demand_settings (
  id uuid primary key default gen_random_uuid(),
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  mess_type text not null default 'all' check (mess_type in ('all', 'boys', 'girls')),
  cutoff_time time not null default '21:00',
  cutoff_day_offset integer not null default -1 check (cutoff_day_offset in (-1, 0)),
  safety_buffer_pct numeric(5,2) not null default 5.00 check (safety_buffer_pct between 0 and 100),
  reply_gap_rate_override numeric(5,4) check (reply_gap_rate_override is null or reply_gap_rate_override between 0 and 1),
  eligible_students_override integer check (eligible_students_override is null or eligible_students_override >= 0),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint mess_demand_settings_meal_mess_unique unique (meal_type, mess_type)
);

-- Seed sensible IST cutoff defaults for combined/boys/girls mess slots.
insert into public.mess_demand_settings (meal_type, mess_type, cutoff_time, cutoff_day_offset, safety_buffer_pct)
values
  ('breakfast', 'all', '21:00', -1, 5.00),
  ('lunch',     'all', '08:30',  0, 5.00),
  ('snacks',    'all', '14:00',  0, 5.00),
  ('dinner',    'all', '16:30',  0, 5.00),
  ('breakfast', 'boys', '21:00', -1, 5.00),
  ('lunch',     'boys', '08:30',  0, 5.00),
  ('snacks',    'boys', '14:00',  0, 5.00),
  ('dinner',    'boys', '16:30',  0, 5.00),
  ('breakfast', 'girls', '21:00', -1, 5.00),
  ('lunch',     'girls', '08:30',  0, 5.00),
  ('snacks',    'girls', '14:00',  0, 5.00),
  ('dinner',    'girls', '16:30',  0, 5.00)
on conflict (meal_type, mess_type) do nothing;

create table if not exists public.mess_demand_slot_overrides (
  id uuid primary key default gen_random_uuid(),
  meal_date date not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  mess_type text not null default 'all' check (mess_type in ('all', 'boys', 'girls')),
  cutoff_at timestamptz,
  eligible_students_override integer check (eligible_students_override is null or eligible_students_override >= 0),
  safety_buffer_pct_override numeric(5,2) check (safety_buffer_pct_override is null or safety_buffer_pct_override between 0 and 100),
  reply_gap_rate_override numeric(5,4) check (reply_gap_rate_override is null or reply_gap_rate_override between 0 and 1),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint mess_demand_slot_overrides_unique unique (meal_date, meal_type, mess_type)
);

-- ============================================================================
-- 2. DISH PORTIONS (reuses public.dishes)
-- ============================================================================

create table if not exists public.dish_portions (
  id uuid primary key default gen_random_uuid(),
  dish_id uuid references public.dishes(id) on delete set null,
  dish_name text not null check (char_length(trim(dish_name)) between 1 and 120),
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  portion_qty numeric(10,2) not null check (portion_qty > 0),
  portion_unit text not null default 'g' check (portion_unit in ('g', 'ml', 'pieces')),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_dish_portions_name_meal
  on public.dish_portions (lower(trim(dish_name)), meal_type);

-- ============================================================================
-- 3. STUDENT MEAL RESPONSES (Eating / Not eating) + ASIA/KOLKATA CUTOFF
-- ============================================================================

create table if not exists public.meal_responses (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users(id) on delete cascade,
  meal_date date not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  mess_type text not null default 'all' check (mess_type in ('all', 'boys', 'girls')),
  status text not null check (status in ('eating', 'not_eating')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint meal_responses_student_date_meal_unique unique (student_id, meal_date, meal_type)
);

create index if not exists idx_meal_responses_slot
  on public.meal_responses (meal_date, meal_type, mess_type, status);

-- Compute effective cutoff timestamp in Asia/Kolkata for a date/meal/mess slot.
create or replace function public.get_meal_cutoff_at(
  p_meal_date date,
  p_meal_type text,
  p_mess_type text default 'all'
)
returns timestamptz
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mess_type text := coalesce(nullif(lower(trim(p_mess_type)), ''), 'all');
  v_override_cutoff timestamptz;
  v_cutoff_time time;
  v_day_offset integer;
begin
  select o.cutoff_at
    into v_override_cutoff
  from public.mess_demand_slot_overrides o
  where o.meal_date = p_meal_date
    and o.meal_type = lower(trim(p_meal_type))
    and o.mess_type in (v_mess_type, 'all')
    and o.cutoff_at is not null
  order by case when o.mess_type = v_mess_type then 0 else 1 end
  limit 1;

  if v_override_cutoff is not null then
    return v_override_cutoff;
  end if;

  select s.cutoff_time, s.cutoff_day_offset
    into v_cutoff_time, v_day_offset
  from public.mess_demand_settings s
  where s.meal_type = lower(trim(p_meal_type))
    and s.mess_type in (v_mess_type, 'all')
  order by case when s.mess_type = v_mess_type then 0 else 1 end
  limit 1;

  if v_cutoff_time is null then
    case lower(trim(p_meal_type))
      when 'breakfast' then v_cutoff_time := '21:00'::time; v_day_offset := -1;
      when 'lunch'     then v_cutoff_time := '08:30'::time; v_day_offset := 0;
      when 'snacks'    then v_cutoff_time := '14:00'::time; v_day_offset := 0;
      else                  v_cutoff_time := '16:30'::time; v_day_offset := 0;
    end case;
  end if;

  -- Interpret local wall-clock time strictly in Asia/Kolkata.
  return (((p_meal_date + v_day_offset)::timestamp + v_cutoff_time) at time zone 'Asia/Kolkata');
end;
$$;

revoke all on function public.get_meal_cutoff_at(date, text, text) from public;
grant execute on function public.get_meal_cutoff_at(date, text, text) to anon, authenticated;

-- Check whether student RSVP is still open in Asia/Kolkata time.
create or replace function public.is_meal_rsvp_open(
  p_meal_date date,
  p_meal_type text,
  p_mess_type text default 'all'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := public.get_meal_cutoff_at(p_meal_date, p_meal_type, p_mess_type);
begin
  return jsonb_build_object(
    'is_open', now() < v_cutoff,
    'cutoff_at', v_cutoff,
    'server_now', now(),
    'timezone', 'Asia/Kolkata'
  );
end;
$$;

revoke all on function public.is_meal_rsvp_open(date, text, text) from public;
grant execute on function public.is_meal_rsvp_open(date, text, text) to anon, authenticated;

-- Trigger: strictly enforce Asia/Kolkata cutoff on every INSERT or UPDATE.
create or replace function public.enforce_meal_response_cutoff()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz;
begin
  v_cutoff := public.get_meal_cutoff_at(new.meal_date, new.meal_type, new.mess_type);

  if now() >= v_cutoff then
    raise exception 'Response cutoff has passed for % on % (Asia/Kolkata).', new.meal_type, new.meal_date
      using errcode = '42501';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_meal_response_cutoff on public.meal_responses;
create trigger trg_enforce_meal_response_cutoff
  before insert or update on public.meal_responses
  for each row
  execute function public.enforce_meal_response_cutoff();

-- ============================================================================
-- 4. PREDICTIONS & POST-MEAL ACTUALS (sample data separated via is_sample)
-- ============================================================================

create table if not exists public.meal_predictions (
  id uuid primary key default gen_random_uuid(),
  meal_date date not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  mess_type text not null default 'all' check (mess_type in ('all', 'boys', 'girls')),
  eligible_students integer not null check (eligible_students >= 0),
  yes_count integer not null default 0 check (yes_count >= 0),
  no_count integer not null default 0 check (no_count >= 0),
  no_reply_count integer not null default 0 check (no_reply_count >= 0),
  reply_gap_rate_used numeric(5,4) not null check (reply_gap_rate_used between 0 and 1),
  reply_gap_rate_is_override boolean not null default false,
  walk_ins_used numeric(8,2) not null default 0 check (walk_ins_used >= 0),
  safety_buffer_pct numeric(5,2) not null default 5.00 check (safety_buffer_pct between 0 and 100),
  predicted_diners numeric(10,2) not null check (predicted_diners >= 0),
  override_diners numeric(10,2) check (override_diners is null or override_diners >= 0),
  confidence_label text not null check (confidence_label in ('low', 'medium', 'high')),
  similar_records_count integer not null default 0 check (similar_records_count >= 0),
  is_sample boolean not null default false,
  saved_by uuid references auth.users(id) on delete set null,
  saved_at timestamptz not null default now(),
  constraint meal_predictions_slot_sample_unique unique (meal_date, meal_type, mess_type, is_sample)
);

create table if not exists public.meal_dish_predictions (
  id uuid primary key default gen_random_uuid(),
  prediction_id uuid not null references public.meal_predictions(id) on delete cascade,
  dish_id uuid references public.dishes(id) on delete set null,
  dish_name text not null,
  portion_unit text not null check (portion_unit in ('g', 'ml', 'pieces')),
  base_portion_qty numeric(10,2) not null check (base_portion_qty > 0),
  adjusted_portion_qty numeric(10,2) not null check (adjusted_portion_qty > 0),
  portion_sample_count integer not null default 0 check (portion_sample_count >= 0),
  sold_out_adjusted boolean not null default false,
  predicted_total_qty numeric(12,2) not null check (predicted_total_qty >= 0),
  override_total_qty numeric(12,2) check (override_total_qty is null or override_total_qty >= 0),
  created_at timestamptz not null default now(),
  constraint meal_dish_predictions_unique unique (prediction_id, dish_name)
);

create table if not exists public.meal_actuals (
  id uuid primary key default gen_random_uuid(),
  meal_date date not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  mess_type text not null default 'all' check (mess_type in ('all', 'boys', 'girls')),
  served_plates integer not null check (served_plates >= 0),
  sold_out boolean not null default false,
  walk_ins_actual integer check (walk_ins_actual is null or walk_ins_actual >= 0),
  eligible_snapshot integer not null default 0 check (eligible_snapshot >= 0),
  yes_snapshot integer not null default 0 check (yes_snapshot >= 0),
  no_snapshot integer not null default 0 check (no_snapshot >= 0),
  no_reply_snapshot integer not null default 0 check (no_reply_snapshot >= 0),
  predicted_diners_snapshot numeric(10,2) check (predicted_diners_snapshot is null or predicted_diners_snapshot >= 0),
  notes text,
  is_sample boolean not null default false,
  recorded_by uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default now(),
  constraint meal_actuals_slot_sample_unique unique (meal_date, meal_type, mess_type, is_sample)
);

create index if not exists idx_meal_actuals_lookup
  on public.meal_actuals (meal_type, mess_type, is_sample, meal_date desc);

create table if not exists public.meal_dish_actuals (
  id uuid primary key default gen_random_uuid(),
  meal_actual_id uuid not null references public.meal_actuals(id) on delete cascade,
  dish_id uuid references public.dishes(id) on delete set null,
  dish_name text not null,
  meal_date date not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  mess_type text not null default 'all' check (mess_type in ('all', 'boys', 'girls')),
  cooked_qty numeric(12,2) not null check (cooked_qty >= 0),
  leftover_qty numeric(12,2) not null default 0 check (leftover_qty >= 0),
  portion_unit text not null default 'g' check (portion_unit in ('g', 'ml', 'pieces')),
  served_plates integer not null check (served_plates >= 0),
  sold_out boolean not null default false,
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  constraint meal_dish_actuals_unique unique (meal_actual_id, dish_name)
);

create index if not exists idx_meal_dish_actuals_lookup
  on public.meal_dish_actuals (lower(trim(dish_name)), meal_type, is_sample, meal_date desc);

-- ============================================================================
-- 5. ROW LEVEL SECURITY
-- ============================================================================

alter table public.mess_demand_settings enable row level security;
alter table public.mess_demand_slot_overrides enable row level security;
alter table public.dish_portions enable row level security;
alter table public.meal_responses enable row level security;
alter table public.meal_predictions enable row level security;
alter table public.meal_dish_predictions enable row level security;
alter table public.meal_actuals enable row level security;
alter table public.meal_dish_actuals enable row level security;

-- Revoke anon access on private/staff tables.
revoke all on public.meal_responses from anon;
revoke all on public.meal_predictions from anon;
revoke all on public.meal_dish_predictions from anon;
revoke all on public.meal_actuals from anon;
revoke all on public.meal_dish_actuals from anon;
revoke all on public.mess_demand_slot_overrides from anon;

-- Grant minimum needed privileges to authenticated users.
grant select, insert, update on public.meal_responses to authenticated;
revoke delete on public.meal_responses from authenticated;
grant select on public.mess_demand_settings to authenticated;
grant select on public.dish_portions to authenticated;
grant insert, update, delete on public.mess_demand_settings to authenticated;
grant select, insert, update, delete on public.mess_demand_slot_overrides to authenticated;
grant insert, update, delete on public.dish_portions to authenticated;
grant select, insert, update, delete on public.meal_predictions to authenticated;
grant select, insert, update, delete on public.meal_dish_predictions to authenticated;
grant select, insert, update, delete on public.meal_actuals to authenticated;
grant select, insert, update, delete on public.meal_dish_actuals to authenticated;

-- meal_responses: students read/insert/update ONLY their own rows.
-- Staff CANNOT select individual rows (totals come from get_meal_demand_totals()).
drop policy if exists "meal_responses_select_own" on public.meal_responses;
create policy "meal_responses_select_own"
  on public.meal_responses for select
  to authenticated
  using (
    student_id = auth.uid()
    and not exists (
      select 1 from public.deactivated_users d where d.user_id = auth.uid()
    )
  );

drop policy if exists "meal_responses_insert_own" on public.meal_responses;
create policy "meal_responses_insert_own"
  on public.meal_responses for insert
  to authenticated
  with check (
    student_id = auth.uid()
    and not exists (
      select 1 from public.deactivated_users d where d.user_id = auth.uid()
    )
    and now() < public.get_meal_cutoff_at(meal_date, meal_type, mess_type)
  );

drop policy if exists "meal_responses_update_own" on public.meal_responses;
create policy "meal_responses_update_own"
  on public.meal_responses for update
  to authenticated
  using (
    student_id = auth.uid()
    and not exists (
      select 1 from public.deactivated_users d where d.user_id = auth.uid()
    )
  )
  with check (
    student_id = auth.uid()
    and not exists (
      select 1 from public.deactivated_users d where d.user_id = auth.uid()
    )
    and now() < public.get_meal_cutoff_at(meal_date, meal_type, mess_type)
  );

-- Settings: authenticated can read cutoffs (needed for student RSVP screen); staff write.
drop policy if exists "mess_demand_settings_select_auth" on public.mess_demand_settings;
create policy "mess_demand_settings_select_auth"
  on public.mess_demand_settings for select
  to authenticated
  using (true);

drop policy if exists "mess_demand_settings_staff_write" on public.mess_demand_settings;
create policy "mess_demand_settings_staff_write"
  on public.mess_demand_settings for all
  to authenticated
  using (public.is_active_mess_staff())
  with check (public.is_active_mess_staff());

-- Slot overrides, portions, predictions, actuals: staff only.
drop policy if exists "mess_demand_slot_overrides_staff" on public.mess_demand_slot_overrides;
create policy "mess_demand_slot_overrides_staff"
  on public.mess_demand_slot_overrides for all
  to authenticated
  using (public.is_active_mess_staff())
  with check (public.is_active_mess_staff());

drop policy if exists "dish_portions_select_auth" on public.dish_portions;
create policy "dish_portions_select_auth"
  on public.dish_portions for select
  to authenticated
  using (public.is_active_mess_staff());

drop policy if exists "dish_portions_staff_write" on public.dish_portions;
create policy "dish_portions_staff_write"
  on public.dish_portions for all
  to authenticated
  using (public.is_active_mess_staff())
  with check (public.is_active_mess_staff());

drop policy if exists "meal_predictions_staff" on public.meal_predictions;
create policy "meal_predictions_staff"
  on public.meal_predictions for all
  to authenticated
  using (public.is_active_mess_staff())
  with check (public.is_active_mess_staff());

drop policy if exists "meal_dish_predictions_staff" on public.meal_dish_predictions;
create policy "meal_dish_predictions_staff"
  on public.meal_dish_predictions for all
  to authenticated
  using (public.is_active_mess_staff())
  with check (public.is_active_mess_staff());

drop policy if exists "meal_actuals_staff" on public.meal_actuals;
create policy "meal_actuals_staff"
  on public.meal_actuals for all
  to authenticated
  using (public.is_active_mess_staff())
  with check (public.is_active_mess_staff());

drop policy if exists "meal_dish_actuals_staff" on public.meal_dish_actuals;
create policy "meal_dish_actuals_staff"
  on public.meal_dish_actuals for all
  to authenticated
  using (public.is_active_mess_staff())
  with check (public.is_active_mess_staff());

-- ============================================================================
-- 6. SECURE STAFF-ONLY TOTALS RPC (no student IDs, emails, or names)
-- ============================================================================

create or replace function public.get_meal_demand_totals(
  p_meal_date date,
  p_meal_type text,
  p_mess_type text default 'all'
)
returns table (
  eligible_students bigint,
  yes_count bigint,
  no_count bigint,
  no_reply_count bigint,
  cutoff_at timestamptz,
  is_open boolean,
  eligible_source text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_meal_type text := lower(trim(p_meal_type));
  v_mess_type text := coalesce(nullif(lower(trim(p_mess_type)), ''), 'all');
  v_override_eligible integer;
  v_default_eligible integer;
  v_eligible bigint;
  v_source text := 'profiles';
  v_yes bigint;
  v_no bigint;
  v_cutoff timestamptz;
begin
  if not public.is_active_mess_staff() then
    raise exception 'Only authorized mess staff, wardens, or admins can view demand totals.'
      using errcode = '42501';
  end if;

  -- Check per-date override first, then default setting override.
  select o.eligible_students_override
    into v_override_eligible
  from public.mess_demand_slot_overrides o
  where o.meal_date = p_meal_date
    and o.meal_type = v_meal_type
    and o.mess_type = v_mess_type
  limit 1;

  if v_override_eligible is not null then
    v_eligible := v_override_eligible;
    v_source := 'override';
  else
    select s.eligible_students_override
      into v_default_eligible
    from public.mess_demand_settings s
    where s.meal_type = v_meal_type
      and s.mess_type = v_mess_type
    limit 1;

    if v_default_eligible is not null then
      v_eligible := v_default_eligible;
      v_source := 'setting';
    else
      select count(*)::bigint
        into v_eligible
      from public.profiles p
      where lower(p.role) = 'student'
        and not exists (
          select 1 from public.deactivated_users d where d.user_id = p.id
        )
        and (
          v_mess_type = 'all'
          or (v_mess_type = 'girls' and lower(coalesce(p.hostel, '')) ~ '(girl|women|female|ladies)')
          or (v_mess_type = 'boys'  and lower(coalesce(p.hostel, '')) ~ '(boy|men|male|gents)')
        );
    end if;
  end if;

  select
    count(*) filter (where r.status = 'eating')::bigint,
    count(*) filter (where r.status = 'not_eating')::bigint
    into v_yes, v_no
  from public.meal_responses r
  where r.meal_date = p_meal_date
    and r.meal_type = v_meal_type
    and (v_mess_type = 'all' or r.mess_type = v_mess_type);

  v_yes := coalesce(v_yes, 0);
  v_no := coalesce(v_no, 0);
  v_eligible := greatest(coalesce(v_eligible, 0), v_yes + v_no);
  v_cutoff := public.get_meal_cutoff_at(p_meal_date, v_meal_type, v_mess_type);

  return query
  select
    v_eligible,
    v_yes,
    v_no,
    greatest(0::bigint, v_eligible - v_yes - v_no),
    v_cutoff,
    now() < v_cutoff,
    v_source;
end;
$$;

revoke all on function public.get_meal_demand_totals(date, text, text) from public, anon;
grant execute on function public.get_meal_demand_totals(date, text, text) to authenticated;

-- Realtime for live menu/settings/actuals/predictions updates.
-- Note: meal_responses is intentionally NOT broadcast to staff so individual
-- responses stay strictly private.
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'mess_demand_settings',
    'mess_demand_slot_overrides',
    'dish_portions',
    'meal_predictions',
    'meal_actuals',
    'meal_dish_actuals'
  ]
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
