-- ============================================================================
-- 020_tomorrow_menu_notifications.sql
-- Optional persistent log + Realtime publication for Tomorrow's Mess Menu
-- alerts delivered to Students and Wardens whenever mess staff publish or
-- update a menu for a date.
-- (Note: The app already delivers live in-app menu notifications directly
--  from public.mess_menu even before running this migration.)
-- ============================================================================

create table if not exists public.menu_notifications (
  id uuid primary key default gen_random_uuid(),
  menu_date date not null unique,
  title text not null,
  body text not null,
  breakfast_items text[] not null default '{}',
  lunch_items text[] not null default '{}',
  snacks_items text[] not null default '{}',
  dinner_items text[] not null default '{}',
  total_dishes integer not null default 0,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists menu_notifications_updated_idx
  on public.menu_notifications (updated_at desc);

alter table public.menu_notifications enable row level security;

drop policy if exists "menu_notifications_select_active" on public.menu_notifications;
create policy "menu_notifications_select_active"
  on public.menu_notifications
  for select
  to authenticated
  using (public.rydo_is_active_user());

revoke insert, update, delete on public.menu_notifications from anon, authenticated;
revoke all on public.menu_notifications from anon;
grant select on public.menu_notifications to authenticated;
grant all on public.menu_notifications to service_role;

create or replace function public.rydo_refresh_menu_notification(p_menu_date date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_breakfast text[];
  v_lunch text[];
  v_snacks text[];
  v_dinner text[];
  v_total integer;
  v_date_label text;
  v_title text;
  v_parts text[] := '{}';
begin
  if p_menu_date is null then
    return;
  end if;

  select
    coalesce(array_agg(dish_name order by dish_name) filter (where lower(meal_type) = 'breakfast'), '{}'),
    coalesce(array_agg(dish_name order by dish_name) filter (where lower(meal_type) = 'lunch'), '{}'),
    coalesce(array_agg(dish_name order by dish_name) filter (where lower(meal_type) = 'snacks'), '{}'),
    coalesce(array_agg(dish_name order by dish_name) filter (where lower(meal_type) = 'dinner'), '{}'),
    count(*)::integer
  into v_breakfast, v_lunch, v_snacks, v_dinner, v_total
  from public.mess_menu
  where menu_date = p_menu_date
    and char_length(trim(dish_name)) > 0;

  if v_total = 0 then
    delete from public.menu_notifications where menu_date = p_menu_date;
    return;
  end if;

  v_date_label := to_char(p_menu_date, 'Dy, Mon FMDD');
  v_title := 'Mess Menu · ' || v_date_label;

  if array_length(v_breakfast, 1) > 0 then
    v_parts := array_append(v_parts, 'Breakfast: ' || array_to_string(v_breakfast, ', '));
  end if;
  if array_length(v_lunch, 1) > 0 then
    v_parts := array_append(v_parts, 'Lunch: ' || array_to_string(v_lunch, ', '));
  end if;
  if array_length(v_snacks, 1) > 0 then
    v_parts := array_append(v_parts, 'Snacks: ' || array_to_string(v_snacks, ', '));
  end if;
  if array_length(v_dinner, 1) > 0 then
    v_parts := array_append(v_parts, 'Dinner: ' || array_to_string(v_dinner, ', '));
  end if;

  insert into public.menu_notifications (
    menu_date,
    title,
    body,
    breakfast_items,
    lunch_items,
    snacks_items,
    dinner_items,
    total_dishes,
    updated_at
  )
  values (
    p_menu_date,
    v_title,
    array_to_string(v_parts, ' · '),
    v_breakfast,
    v_lunch,
    v_snacks,
    v_dinner,
    v_total,
    now()
  )
  on conflict (menu_date) do update
  set
    title = excluded.title,
    body = excluded.body,
    breakfast_items = excluded.breakfast_items,
    lunch_items = excluded.lunch_items,
    snacks_items = excluded.snacks_items,
    dinner_items = excluded.dinner_items,
    total_dishes = excluded.total_dishes,
    updated_at = now();
end;
$$;

create or replace function public.rydo_on_mess_menu_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.rydo_refresh_menu_notification(new.menu_date);
  end if;
  if tg_op in ('DELETE', 'UPDATE') and (tg_op = 'DELETE' or old.menu_date is distinct from new.menu_date) then
    perform public.rydo_refresh_menu_notification(old.menu_date);
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_mess_menu_notify on public.mess_menu;
create trigger trg_mess_menu_notify
  after insert or update or delete on public.mess_menu
  for each row
  execute function public.rydo_on_mess_menu_change();

do $$
begin
  alter publication supabase_realtime add table public.menu_notifications;
exception
  when duplicate_object or undefined_object then null;
end $$;

notify pgrst, 'reload schema';
