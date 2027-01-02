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

export function getTomorrowIstDate(now: Date = new Date()): string {
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(tomorrow);
}

export function getTomorrowIstWeekdayName(now: Date = new Date()): string {
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
  }).format(tomorrow);
}

export function formatMenuDateShort(isoDate: string): string {
  const clean = isoDate.slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return clean;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 6, 0, 0));
  if (Number.isNaN(date.getTime())) return clean;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export interface MenuDishItem {
  id: string;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
}

export interface RawMenuNotificationRow {
  id?: string | number | null;
  menu_date?: string | null;
  day_of_week?: string | null;
  meal_type?: string | null;
  dish_name?: string | null;
  is_veg?: boolean | null;
}

export interface TomorrowMenuSummary {
  menuDate: string;
  dateLabel: string;
  isTomorrow: boolean;
  meals: Record<MealType, MenuDishItem[]>;
  totalDishes: number;
  fingerprint: string;
  title: string;
  body: string;
}

export function buildMenuNotificationSummary(
  rows: RawMenuNotificationRow[],
  targetDate: string,
  now: Date = new Date()
): TomorrowMenuSummary | null {
  const cleanDate = targetDate.slice(0, 10);
  const meals: Record<MealType, MenuDishItem[]> = {
    breakfast: [],
    lunch: [],
    snacks: [],
    dinner: [],
  };

  let totalDishes = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const name = typeof r.dish_name === 'string' ? r.dish_name.trim() : '';
    if (!name) continue;
    const mealType = normalizeMealType(r.meal_type);
    const exists = meals[mealType].some(
      (item) => item.name.toLowerCase() === name.toLowerCase()
    );
    if (exists) continue;
    meals[mealType].push({
      id: r.id != null ? String(r.id) : `${cleanDate}-${mealType}-${i}`,
      name,
      mealType,
      isVeg: typeof r.is_veg === 'boolean' ? r.is_veg : null,
    });
    totalDishes += 1;
  }

  if (totalDishes === 0) return null;

  const isTomorrow = cleanDate === getTomorrowIstDate(now);
  const dateLabel = formatMenuDateShort(cleanDate);
  const fingerprintParts = MEAL_ORDER.map(
    (meal) =>
      `${meal}:${meals[meal]
        .map((d) => `${d.name.toLowerCase()}(${d.isVeg === false ? 'n' : 'v'})`)
        .sort()
        .join(',')}`
  );
  const fingerprint = `${cleanDate}|${fingerprintParts.join('|')}`;

  const title = isTomorrow
    ? `Tomorrow's Mess Menu · ${dateLabel}`
    : `Mess Menu Published · ${dateLabel}`;

  const bodyLines = MEAL_ORDER.filter((meal) => meals[meal].length > 0).map(
    (meal) => `${MEAL_LABELS[meal]}: ${meals[meal].map((d) => d.name).join(', ')}`
  );

  return {
    menuDate: cleanDate,
    dateLabel,
    isTomorrow,
    meals,
    totalDishes,
    fingerprint,
    title,
    body: bodyLines.join(' · '),
  };
}

export function selectMenuRowsForDate(
  rows: RawMenuNotificationRow[],
  targetDate: string,
  targetWeekday: string
): RawMenuNotificationRow[] {
  const cleanDate = targetDate.slice(0, 10);
  const cleanDay = targetWeekday.trim().toLowerCase();
  const dated = rows.filter(
    (row) => row.menu_date && row.menu_date.slice(0, 10) === cleanDate
  );
  if (dated.length > 0) return dated;
  return rows.filter(
    (row) => !row.menu_date && row.day_of_week?.trim().toLowerCase() === cleanDay
  );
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
