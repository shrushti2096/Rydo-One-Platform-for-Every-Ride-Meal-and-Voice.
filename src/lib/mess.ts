export type MealType = 'breakfast' | 'lunch' | 'snacks' | 'dinner';

export const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'snacks', 'dinner'];

export const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  snacks: 'Snacks',
  dinner: 'Dinner',
};

export const MEAL_TIMES: Record<MealType, string> = {
  breakfast: '7:30 – 9:30 AM',
  lunch: '12:30 – 2:30 PM',
  snacks: '5:00 – 6:00 PM',
  dinner: '7:30 – 9:30 PM',
};

export function normalizeMealType(raw?: string | null): MealType {
  const lower = (raw ?? '').trim().toLowerCase();
  if (MEAL_ORDER.includes(lower as MealType)) {
    return lower as MealType;
  }
  return 'lunch';
}

export function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return 'Closed';
  const totalSeconds = Math.floor(msRemaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(minutes)}m left`;
  return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s left`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getTodayWeekdayName(): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(
    new Date()
  );
}

export function getTodayIstWeekdayName(): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
  }).format(new Date());
}

/** Converts an ISO timestamp into a local `YYYY-MM-DDTHH:mm` string for <input type="datetime-local">. */
export function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function isMissingTableError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  return /could not find the table|does not exist|schema cache/i.test(
    error.message ?? ''
  );
}

export const MESS_SQL_SETUP = `-- Run /supabase/migrations/006_mess.sql and 011_voting_and_feedback_security.sql in the Supabase SQL Editor.
create table if not exists public.dishes (
  id uuid primary key default gen_random_uuid(),
  name text unique not null check (char_length(trim(name)) between 1 and 120),
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  is_veg boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.mess_menu (
  id uuid primary key default gen_random_uuid(),
  menu_date date,
  day_of_week text,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  dish_name text not null,
  is_veg boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.voting_polls (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Weekly Menu Vote',
  closes_at timestamptz,
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dish_votes (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid references public.voting_polls(id) on delete set null,
  dish_id uuid references public.dishes(id) on delete set null,
  dish_name text not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'snacks', 'dinner')),
  student_id uuid references auth.users(id) on delete set null,
  vote_date date not null default current_date,
  created_at timestamptz not null default now(),
  constraint dish_votes_student_meal_date_unique unique (student_id, meal_type, vote_date)
);

alter table public.dishes enable row level security;
alter table public.mess_menu enable row level security;
alter table public.voting_polls enable row level security;
alter table public.dish_votes enable row level security;`;
