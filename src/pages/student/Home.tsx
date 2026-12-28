import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bus,
  ClipboardList,
  MapPin,
  MessageSquare,
  MessageSquareWarning,
  RefreshCw,
  Search,
  UserCircle,
  UtensilsCrossed,
  Vote,
} from 'lucide-react';
import { StudentMealRsvp } from '../../components/StudentMealRsvp';
import { useAuth } from '../../hooks/useAuth';
import { getTodayIsoDate, getTodayWeekdayName } from '../../lib/mess';
import { isSupabaseConfigured, supabase, supabaseConfig } from '../../lib/supabase';

export type StudentDestination =
  | 'live-bus'
  | 'mess-menu'
  | 'voting'
  | 'feedback'
  | 'raise-complaint'
  | 'track-complaint'
  | 'complaint-board'
  | 'profile'
  | 'login';

interface StudentHomeProps {
  onNavigate?: (destination: StudentDestination) => void;
}

type MealType = 'breakfast' | 'lunch' | 'snacks' | 'dinner';

interface PublishedMenuRow {
  id?: string | number;
  menu_date?: string | null;
  day_of_week?: string | null;
  meal_type: string;
  dish_name: string;
  is_veg?: boolean | null;
}

interface MenuDisplayItem {
  id: string;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
}

interface BusRouteRow {
  code: string;
  name: string;
  capacity?: number | null;
  active?: boolean | null;
}

const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'snacks', 'dinner'];

const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  snacks: 'Snacks',
  dinner: 'Dinner',
};

const MEAL_TIMES: Record<MealType, string> = {
  breakfast: '7:30 – 9:30 AM',
  lunch: '12:30 – 2:30 PM',
  snacks: '5:00 – 6:00 PM',
  dinner: '7:30 – 9:30 PM',
};

const SHORTCUTS: Array<{
  destination: Exclude<StudentDestination, 'login'>;
  title: string;
  description: string;
  icon: typeof Bus;
}> = [
  {
    destination: 'live-bus',
    title: 'Live Bus',
    description: 'Track active campus routes and stops.',
    icon: MapPin,
  },
  {
    destination: 'mess-menu',
    title: 'Mess Menu',
    description: 'Browse the full daily and weekly meal list.',
    icon: UtensilsCrossed,
  },
  {
    destination: 'voting',
    title: 'Dish Voting',
    description: 'Vote for dishes in upcoming hostel menus.',
    icon: Vote,
  },
  {
    destination: 'raise-complaint',
    title: 'Raise Complaint',
    description: 'Report room, water, power, or hostel issues.',
    icon: MessageSquareWarning,
  },
  {
    destination: 'track-complaint',
    title: 'Track Complaint',
    description: 'Follow status updates on raised tickets.',
    icon: Search,
  },
  {
    destination: 'feedback',
    title: 'Mess Feedback',
    description: 'Rate meals and share suggestions with staff.',
    icon: ClipboardList,
  },
  {
    destination: 'complaint-board',
    title: 'Complaint Board',
    description: 'Read approved public issues and staff replies.',
    icon: MessageSquare,
  },
  {
    destination: 'profile',
    title: 'My Profile',
    description: 'Edit your details, password, and session.',
    icon: UserCircle,
  },
];

function getDefaultMealFilter(): MealType {
  const hour = new Date().getHours();
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  if (hour < 19) return 'snacks';
  return 'dinner';
}

function normalizeMealType(value: string): MealType {
  const lower = value.toLowerCase();
  if (MEAL_ORDER.includes(lower as MealType)) {
    return lower as MealType;
  }
  return 'lunch';
}

function formatToday(): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date());
}

export default function StudentHome({ onNavigate }: StudentHomeProps) {
  const { user } = useAuth();

  const [selectedMeal, setSelectedMeal] = useState<'all' | MealType>(() =>
    getDefaultMealFilter()
  );

  const [menuItems, setMenuItems] = useState<MenuDisplayItem[]>([]);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [routes, setRoutes] = useState<BusRouteRow[]>([]);
  const [busLoading, setBusLoading] = useState(true);
  const [busError, setBusError] = useState<string | null>(null);

  const loadDashboardData = useCallback(async () => {
    const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
    const anonKey = supabaseConfig.anonKey;

    if (!baseUrl || !anonKey) {
      const msg =
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';
      setMenuError(msg);
      setBusError(msg);
      setMenuLoading(false);
      setBusLoading(false);
      return;
    }

    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    };

    setMenuLoading(true);
    setBusLoading(true);
    setMenuError(null);
    setBusError(null);

    const todayIso = getTodayIsoDate();
    const todayWeekday = getTodayWeekdayName().toLowerCase();

    const menuRequest = fetch(
      `${baseUrl}/rest/v1/mess_menu?select=id,menu_date,day_of_week,meal_type,dish_name,is_veg&order=meal_type.asc,dish_name.asc`,
      { headers }
    )
      .then(async (response) => {
        if (response.status === 404) {
          return { rows: [] as MenuDisplayItem[], error: null };
        }
        if (!response.ok) {
          throw new Error("Could not load today's published mess menu right now.");
        }
        const data = (await response.json()) as PublishedMenuRow[];
        if (!Array.isArray(data)) {
          return { rows: [] as MenuDisplayItem[], error: null };
        }
        const datedToday = data.filter(
          (row) => row.menu_date && row.menu_date.slice(0, 10) === todayIso
        );
        const selected =
          datedToday.length > 0
            ? datedToday
            : data.filter(
                (row) =>
                  !row.menu_date &&
                  row.day_of_week?.trim().toLowerCase() === todayWeekday
              );

        const mapped: MenuDisplayItem[] = selected
          .filter((row) => Boolean(row.dish_name?.trim()))
          .map((row, idx) => ({
            id: String(row.id ?? `menu-${todayIso}-${idx}`),
            name: row.dish_name.trim(),
            mealType: normalizeMealType(row.meal_type),
            isVeg: typeof row.is_veg === 'boolean' ? row.is_veg : null,
          }));
        return { rows: mapped, error: null };
      })
      .catch((err: unknown) => ({
        rows: [] as MenuDisplayItem[],
        error:
          err instanceof Error
            ? err.message
            : 'Unable to reach the mess menu service.',
      }));

    const busesRequest = fetch(
      `${baseUrl}/rest/v1/bus_routes?select=code,name,capacity,active&active=eq.true&order=code.asc`,
      { headers }
    )
      .then(async (response) => {
        if (response.status === 404) {
          return { rows: [] as BusRouteRow[], error: null };
        }
        if (!response.ok) {
          throw new Error('Could not load bus routes right now.');
        }
        const data = (await response.json()) as BusRouteRow[];
        return { rows: Array.isArray(data) ? data : [], error: null };
      })
      .catch((err: unknown) => ({
        rows: [] as BusRouteRow[],
        error:
          err instanceof Error
            ? err.message
            : 'Unable to reach the bus tracking service.',
      }));

    const [menuResult, busesResult] = await Promise.all([
      menuRequest,
      busesRequest,
    ]);

    setMenuItems(menuResult.rows);
    setMenuError(menuResult.error);
    setMenuLoading(false);

    setRoutes(busesResult.rows);
    setBusError(busesResult.error);
    setBusLoading(false);
  }, []);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('student-home-menu-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mess_menu' },
        () => void loadDashboardData()
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadDashboardData]);

  const groupedDishes: Record<MealType, MenuDisplayItem[]> = {
    breakfast: [],
    lunch: [],
    snacks: [],
    dinner: [],
  };

  for (const item of menuItems) {
    groupedDishes[item.mealType].push(item);
  }

  const visibleMeals = selectedMeal === 'all' ? MEAL_ORDER : [selectedMeal];
  const hasVisibleDishes = visibleMeals.some(
    (meal) => groupedDishes[meal].length > 0
  );

  function handleShortcutClick(destination: StudentDestination) {
    onNavigate?.(destination);
  }

  const isRefreshing = menuLoading || busLoading;

  return (
    <div className="space-y-8">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {formatToday()}
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            Student Portal
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            {user ? `Welcome back, ${user.fullName}` : 'Student Home'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Check today&apos;s mess menu, active shuttle routes, and quick
            hostel actions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadDashboardData()}
          disabled={isRefreshing}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      {/* Main 2-column grid: Today's Menu & Bus Status */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Today's Menu */}
        <section
          aria-labelledby="todays-menu-heading"
          className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2
                id="todays-menu-heading"
                className="text-lg font-semibold text-slate-900"
              >
                Today&apos;s Menu
              </h2>
              <p className="mt-0.5 text-sm text-slate-600">
                Published hostel meals grouped by serving slot.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleShortcutClick('mess-menu')}
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-700 transition-colors hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <span>Full menu</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Interactive Meal Filter Tabs */}
          <div
            role="tablist"
            aria-label="Filter menu by meal"
            className="mt-5 flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
          >
            {(['all', ...MEAL_ORDER] as const).map((meal) => {
              const active = selectedMeal === meal;
              const label = meal === 'all' ? 'All' : MEAL_LABELS[meal];
              return (
                <button
                  key={meal}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedMeal(meal)}
                  className={`min-h-[36px] flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="mt-5">
            {menuLoading ? (
              <div className="space-y-3" aria-busy="true">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-11 animate-pulse rounded-md bg-slate-100"
                  />
                ))}
              </div>
            ) : menuError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-medium">Unable to load menu</p>
                  <p className="text-rose-700">{menuError}</p>
                </div>
              </div>
            ) : !hasVisibleDishes ? (
              <div className="rounded-lg border border-dashed border-slate-300 px-5 py-8 text-center">
                <UtensilsCrossed
                  className="mx-auto h-6 w-6 text-slate-400"
                  aria-hidden="true"
                />
                <p className="mt-2.5 text-sm font-medium text-slate-900">
                  Today&apos;s menu hasn&apos;t been published yet
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Once mess staff publish today&apos;s menu, it will appear here
                  automatically.
                </p>
                <button
                  type="button"
                  onClick={() => handleShortcutClick('voting')}
                  className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
                >
                  <span>Vote on dishes</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {visibleMeals.map((meal) => {
                  const items = groupedDishes[meal];
                  if (items.length === 0) return null;
                  return (
                    <div key={meal} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">
                          {MEAL_LABELS[meal]}
                        </h3>
                        <span className="font-mono text-xs tabular-nums text-slate-500">
                          {MEAL_TIMES[meal]}
                        </span>
                      </div>
                      <ul className="mt-2.5 divide-y divide-slate-100">
                        {items.map((dish) => (
                          <li
                            key={dish.id}
                            className="flex items-center justify-between gap-3 py-2 text-sm"
                          >
                            <span className="text-slate-800">{dish.name}</span>
                            {dish.isVeg !== null && (
                              <span
                                className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                                  dish.isVeg
                                    ? 'text-emerald-700'
                                    : 'text-amber-800'
                                }`}
                              >
                                {dish.isVeg ? 'Veg' : 'Non-veg'}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Bus Status */}
        <section
          aria-labelledby="bus-status-heading"
          className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2
                id="bus-status-heading"
                className="text-lg font-semibold text-slate-900"
              >
                Bus Status
              </h2>
              <p className="mt-0.5 text-sm text-slate-600">
                Active hostel shuttle routes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleShortcutClick('live-bus')}
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-700 transition-colors hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <span>Live map</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-5">
            {busLoading ? (
              <div className="space-y-3" aria-busy="true">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-14 animate-pulse rounded-md bg-slate-100"
                  />
                ))}
              </div>
            ) : busError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-medium">Unable to load bus status</p>
                  <p className="text-rose-700">{busError}</p>
                </div>
              </div>
            ) : routes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 px-5 py-8 text-center">
                <Bus
                  className="mx-auto h-6 w-6 text-slate-400"
                  aria-hidden="true"
                />
                <p className="mt-2.5 text-sm font-medium text-slate-900">
                  No active buses found
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Routes will appear once admins configure buses in Supabase.
                </p>
                <button
                  type="button"
                  onClick={() => handleShortcutClick('live-bus')}
                  className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
                >
                  <span>Open live bus</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200">
                {routes.map((route) => (
                  <li
                    key={route.code}
                    className="flex items-start justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-semibold tabular-nums text-indigo-700">
                        {route.code}
                      </p>
                      <p className="mt-0.5 text-sm font-medium text-slate-900">
                        {route.name}
                      </p>
                    </div>
                    <div className="shrink-0 text-right text-xs text-slate-600">
                      <p className="font-medium text-emerald-700">Active</p>
                      {typeof route.capacity === 'number' && (
                        <p className="mt-0.5 font-mono tabular-nums text-slate-500">
                          {route.capacity} seats
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <button
              type="button"
              onClick={() => handleShortcutClick('live-bus')}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>Track Live Bus</span>
            </button>
          </div>
        </section>
      </div>

      {/* Student Meal Attendance (RSVP before IST cutoff) */}
      <StudentMealRsvp />

      {/* Shortcuts */}
      <section aria-labelledby="shortcuts-heading" className="space-y-4">
        <div>
          <h2
            id="shortcuts-heading"
            className="text-lg font-semibold text-slate-900"
          >
            Shortcuts
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Jump straight to the tools students use every day.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SHORTCUTS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.destination}
                type="button"
                onClick={() => handleShortcutClick(item.destination)}
                className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                <div className="flex w-full items-start justify-between gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-800 transition-colors group-hover:bg-indigo-50 group-hover:text-indigo-700">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <ArrowRight
                    className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-700"
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {item.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    {item.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
