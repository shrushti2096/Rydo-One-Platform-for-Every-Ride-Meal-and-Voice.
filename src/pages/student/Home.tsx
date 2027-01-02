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
import { TomorrowMenuNotification } from '../../components/TomorrowMenuNotification';
import { useAuth } from '../../hooks/useAuth';
import { useTomorrowMenu } from '../../hooks/useTomorrowMenu';
import {
  getTodayIstDate,
  getTodayIstWeekdayName,
  isMissingTableError,
} from '../../lib/mess';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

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
  cardClass: string;
  tileClass: string;
  arrowClass: string;
}> = [
  {
    destination: 'live-bus',
    title: 'Live Bus',
    description: 'Track active campus routes and stops.',
    icon: MapPin,
    cardClass: 'rydo-tint-teal',
    tileClass: 'bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-sm',
    arrowClass: 'group-hover:text-indigo-700',
  },
  {
    destination: 'mess-menu',
    title: 'Mess Menu',
    description: 'Browse the full daily and weekly meal list.',
    icon: UtensilsCrossed,
    cardClass: 'rydo-tint-amber',
    tileClass: 'bg-gradient-to-br from-amber-500 to-amber-600 text-white shadow-sm',
    arrowClass: 'group-hover:text-amber-700',
  },
  {
    destination: 'voting',
    title: 'Dish Voting',
    description: 'Vote for dishes in upcoming hostel menus.',
    icon: Vote,
    cardClass: 'rydo-tint-iris',
    tileClass: 'bg-gradient-to-br from-iris-500 to-iris-700 text-white shadow-sm',
    arrowClass: 'group-hover:text-iris-700',
  },
  {
    destination: 'raise-complaint',
    title: 'Raise Complaint',
    description: 'Report room, water, power, or hostel issues.',
    icon: MessageSquareWarning,
    cardClass: 'rydo-tint-rose',
    tileClass: 'bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-sm',
    arrowClass: 'group-hover:text-rose-700',
  },
  {
    destination: 'track-complaint',
    title: 'Track Complaint',
    description: 'Follow status updates on raised tickets.',
    icon: Search,
    cardClass: 'rydo-tint-blue',
    tileClass: 'bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-sm',
    arrowClass: 'group-hover:text-blue-700',
  },
  {
    destination: 'feedback',
    title: 'Mess Feedback',
    description: 'Rate meals and share suggestions with staff.',
    icon: ClipboardList,
    cardClass: 'rydo-tint-mint',
    tileClass: 'bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-sm',
    arrowClass: 'group-hover:text-emerald-700',
  },
  {
    destination: 'complaint-board',
    title: 'Complaint Board',
    description: 'Read approved public issues and staff replies.',
    icon: MessageSquare,
    cardClass: 'rydo-tint-coral',
    tileClass: 'bg-gradient-to-br from-coral-600 to-coral-700 text-white shadow-sm',
    arrowClass: 'group-hover:text-coral-700',
  },
  {
    destination: 'profile',
    title: 'My Profile',
    description: 'Edit your details, password, and session.',
    icon: UserCircle,
    cardClass: 'rydo-tint-sky',
    tileClass: 'bg-gradient-to-br from-sky-600 to-sky-700 text-white shadow-sm',
    arrowClass: 'group-hover:text-sky-700',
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
  const { summary: tomorrowMenu, refresh: refreshTomorrowMenu } = useTomorrowMenu({
    enabled: Boolean(user),
    channelKey: 'student-home',
  });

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
    if (!isSupabaseConfigured) {
      const msg =
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';
      setMenuError(msg);
      setBusError(msg);
      setMenuLoading(false);
      setBusLoading(false);
      return;
    }

    setMenuLoading(true);
    setBusLoading(true);
    setMenuError(null);
    setBusError(null);

    const todayIso = getTodayIstDate();
    const todayWeekday = getTodayIstWeekdayName().toLowerCase();

    const menuRequest = (async () => {
      try {
        const { data, error } = await supabase
          .from('mess_menu')
          .select('id, menu_date, day_of_week, meal_type, dish_name, is_veg')
          .order('meal_type', { ascending: true })
          .order('dish_name', { ascending: true });

        if (error) {
          if (isMissingTableError(error)) {
            return { rows: [] as MenuDisplayItem[], error: null };
          }
          throw new Error("Could not load today's published mess menu right now.");
        }

        const rows = (data ?? []) as PublishedMenuRow[];
        const datedToday = rows.filter(
          (row) => row.menu_date && row.menu_date.slice(0, 10) === todayIso
        );
        const selected =
          datedToday.length > 0
            ? datedToday
            : rows.filter(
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
      } catch (err: unknown) {
        return {
          rows: [] as MenuDisplayItem[],
          error:
            err instanceof Error
              ? err.message
              : 'Unable to reach the mess menu service.',
        };
      }
    })();

    const busesRequest = (async () => {
      try {
        const { data, error } = await supabase
          .from('bus_routes')
          .select('code, name, capacity, active')
          .eq('active', true)
          .order('code', { ascending: true });

        if (error) {
          if (isMissingTableError(error)) {
            return { rows: [] as BusRouteRow[], error: null };
          }
          throw new Error('Could not load bus routes right now.');
        }

        return {
          rows: Array.isArray(data) ? (data as BusRouteRow[]) : [],
          error: null,
        };
      } catch (err: unknown) {
        return {
          rows: [] as BusRouteRow[],
          error:
            err instanceof Error
              ? err.message
              : 'Unable to reach the bus tracking service.',
        };
      }
    })();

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
      {/* Atmospheric Header */}
      <header className="rydo-hero-surface flex flex-col gap-4 rounded-2xl p-6 sm:flex-row sm:items-end sm:justify-between sm:p-7">
        <div>
          <p className="text-xs font-medium text-indigo-700/85">
            {formatToday()}
            <span className="mx-1.5 text-slate-400" aria-hidden="true">
              ·
            </span>
            Student Portal
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            {user ? `Welcome back, ${user.fullName}` : 'Student Home'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Check today&apos;s mess menu, active shuttle routes, and quick
            hostel actions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadDashboardData();
            void refreshTomorrowMenu();
          }}
          disabled={isRefreshing}
          className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 self-start rounded-xl border border-slate-200/90 bg-white/90 px-4 py-2 text-sm font-medium text-slate-800 shadow-xs transition-all hover:border-slate-300 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      {/* Tomorrow's Menu Live Notification Card */}
      {tomorrowMenu && (
        <TomorrowMenuNotification
          summary={tomorrowMenu}
          variant="card"
          defaultExpanded
          showDesktopAlertButton
          onOpenMenu={() => handleShortcutClick('mess-menu')}
        />
      )}

      {/* Main 2-column grid: Today's Menu & Bus Status */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Today's Menu */}
        <section
          aria-labelledby="todays-menu-heading"
          className="rydo-tint-amber rounded-2xl p-6 shadow-sm lg:col-span-7"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2
                id="todays-menu-heading"
                className="text-lg font-bold text-slate-900"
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
              className="inline-flex items-center gap-1 text-sm font-semibold text-amber-700 transition-colors hover:text-amber-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 whitespace-nowrap shrink-0"
            >
              <span>Full menu</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Interactive Meal Filter Tabs */}
          <div
            role="tablist"
            aria-label="Filter menu by meal"
            className="mt-5 flex items-center gap-1 overflow-x-auto rounded-xl border border-amber-200/70 bg-white/75 p-1"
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
                  className={`min-h-[36px] flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-gradient-to-r from-amber-500 to-coral-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-amber-800'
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
                    className="rydo-skeleton h-11 rounded-xl"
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
          className="rydo-tint-mint rounded-2xl p-6 shadow-sm lg:col-span-5"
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
                    className="rydo-skeleton h-14 rounded-xl"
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
              className="rydo-btn-primary mt-5 flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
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
          {SHORTCUTS.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.destination}
                type="button"
                onClick={() => handleShortcutClick(item.destination)}
                style={{ animationDelay: `${Math.min(index * 40, 280)}ms` }}
                className={`${item.cardClass} rydo-card-hover rydo-card-rise group flex cursor-pointer flex-col justify-between rounded-2xl p-5 text-left shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600`}
              >
                <div className="flex w-full items-start justify-between gap-3">
                  <div
                    className={`flex h-11 w-11 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105 ${item.tileClass}`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <ArrowRight
                    className={`h-4 w-4 text-slate-400 transition-all duration-200 group-hover:translate-x-1 ${item.arrowClass}`}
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
