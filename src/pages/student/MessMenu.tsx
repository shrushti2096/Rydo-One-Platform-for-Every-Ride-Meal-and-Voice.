import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ClipboardList,
  RefreshCw,
  Search,
  UtensilsCrossed,
  Vote,
  X,
} from 'lucide-react';
import { TomorrowMenuNotification } from '../../components/TomorrowMenuNotification';
import { useAuth } from '../../hooks/useAuth';
import { useTomorrowMenu } from '../../hooks/useTomorrowMenu';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

export type MessMenuDestination = 'voting' | 'feedback';

interface MessMenuProps {
  onNavigate?: (destination: MessMenuDestination) => void;
}

type MealType = 'breakfast' | 'lunch' | 'snacks' | 'dinner';
type DietaryFilter = 'all' | 'veg' | 'non-veg';

interface MenuItem {
  id: string;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
  dayLabel: string | null;
}

interface PublishedMenuRow {
  id?: string | number;
  day_of_week?: string | null;
  menu_date?: string | null;
  meal_type?: string | null;
  dish_name?: string | null;
  is_veg?: boolean | null;
}

interface DishRow {
  id?: string | number;
  name: string;
  meal_type: string;
  is_veg?: boolean | null;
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

function normalizeMealType(raw?: string | null): MealType {
  const lower = (raw ?? '').toLowerCase();
  if (MEAL_ORDER.includes(lower as MealType)) {
    return lower as MealType;
  }
  return 'lunch';
}

function formatDayLabel(row: PublishedMenuRow): string | null {
  if (row.day_of_week && row.day_of_week.trim()) {
    return row.day_of_week.trim();
  }
  if (row.menu_date) {
    const parsed = new Date(row.menu_date);
    if (!Number.isNaN(parsed.getTime())) {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(parsed);
    }
  }
  return null;
}

export default function MessMenu({ onNavigate }: MessMenuProps) {
  const { user } = useAuth();
  const { summary: tomorrowMenu, refresh: refreshTomorrowMenu } = useTomorrowMenu({
    enabled: Boolean(user),
    channelKey: 'mess-menu-page',
  });
  const [items, setItems] = useState<MenuItem[]>([]);
  const [dataSource, setDataSource] = useState<'published' | 'dishes' | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [selectedDay, setSelectedDay] = useState<string>('all');
  const [selectedMeal, setSelectedMeal] = useState<'all' | MealType>('all');
  const [dietaryFilter, setDietaryFilter] = useState<DietaryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const loadMenu = useCallback(async (isManualRefresh = false) => {
    if (!isSupabaseConfigured) {
      setError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      setLoading(false);
      setRefreshing(false);
      return;
    }

    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      // Try the published mess_menu schedule first using the authenticated client.
      const publishedRes = await supabase
        .from('mess_menu')
        .select('id, day_of_week, menu_date, meal_type, dish_name, is_veg')
        .order('menu_date', { ascending: true })
        .order('meal_type', { ascending: true });

      if (!publishedRes.error && Array.isArray(publishedRes.data) && publishedRes.data.length > 0) {
        const rows = publishedRes.data as PublishedMenuRow[];
        const mapped: MenuItem[] = rows
          .filter((r) => typeof r.dish_name === 'string' && r.dish_name.trim())
          .map((r, idx) => ({
            id: String(r.id ?? `menu-${idx}`),
            name: r.dish_name!.trim(),
            mealType: normalizeMealType(r.meal_type),
            isVeg: typeof r.is_veg === 'boolean' ? r.is_veg : null,
            dayLabel: formatDayLabel(r),
          }));
        setItems(mapped);
        setDataSource('published');
        setLastUpdated(new Date());
        return;
      }

      // Fall back to active dishes from supabase/seed.sql if mess_menu is missing or empty.
      const dishesRes = await supabase
        .from('dishes')
        .select('id, name, meal_type, is_veg, active')
        .eq('active', true)
        .order('meal_type', { ascending: true })
        .order('name', { ascending: true });

      if (
        dishesRes.error &&
        (dishesRes.error.code === 'PGRST205' ||
          dishesRes.error.code === '42P01' ||
          /could not find the table|does not exist|schema cache/i.test(
            dishesRes.error.message ?? ''
          ))
      ) {
        setItems([]);
        setDataSource('dishes');
        setLastUpdated(new Date());
        return;
      }

      if (dishesRes.error) {
        throw new Error('Could not load the mess menu from Supabase.');
      }

      const dishRows = (dishesRes.data ?? []) as DishRow[];
      const mappedDishes: MenuItem[] = Array.isArray(dishRows)
        ? dishRows.map((d, idx) => ({
            id: String(d.id ?? `dish-${idx}`),
            name: d.name,
            mealType: normalizeMealType(d.meal_type),
            isVeg: typeof d.is_veg === 'boolean' ? d.is_veg : null,
            dayLabel: null,
          }))
        : [];

      setItems(mappedDishes);
      setDataSource('dishes');
      setLastUpdated(new Date());
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach the mess menu service.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadMenu(false);
  }, [loadMenu]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('student-mess-menu-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mess_menu' },
        () => {
          void loadMenu(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dishes' },
        () => {
          void loadMenu(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadMenu]);

  const availableDays = useMemo(() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const item of items) {
      if (item.dayLabel && !seen.has(item.dayLabel)) {
        seen.add(item.dayLabel);
        ordered.push(item.dayLabel);
      }
    }
    return ordered;
  }, [items]);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedDay !== 'all' && item.dayLabel !== selectedDay) return false;
      if (selectedMeal !== 'all' && item.mealType !== selectedMeal) return false;
      if (dietaryFilter === 'veg' && item.isVeg !== true) return false;
      if (dietaryFilter === 'non-veg' && item.isVeg !== false) return false;
      if (query && !item.name.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [items, selectedDay, selectedMeal, dietaryFilter, searchQuery]);

  const groupedByMeal = useMemo(() => {
    const groups: Record<MealType, MenuItem[]> = {
      breakfast: [],
      lunch: [],
      snacks: [],
      dinner: [],
    };
    for (const item of filteredItems) {
      groups[item.mealType].push(item);
    }
    return groups;
  }, [filteredItems]);

  const hasActiveFilters =
    selectedDay !== 'all' ||
    selectedMeal !== 'all' ||
    dietaryFilter !== 'all' ||
    searchQuery.trim().length > 0;

  function clearFilters() {
    setSelectedDay('all');
    setSelectedMeal('all');
    setDietaryFilter('all');
    setSearchQuery('');
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {user?.role === 'warden' ? 'Warden Portal' : 'Student Portal'}
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            {dataSource === 'published'
              ? 'Published Menu'
              : dataSource === 'dishes'
                ? 'Active Dish List'
                : 'Mess Menu'}
            {lastUpdated && (
              <>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono tabular-nums">
                  Updated {lastUpdated.toLocaleTimeString()}
                </span>
              </>
            )}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Mess Menu
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Browse breakfast, lunch, snacks, and dinner items published for the
            hostel mess.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadMenu(true);
            void refreshTomorrowMenu();
          }}
          disabled={loading || refreshing}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      {tomorrowMenu && (
        <TomorrowMenuNotification
          summary={tomorrowMenu}
          variant="card"
          defaultExpanded
          showDesktopAlertButton
        />
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          {/* Meal Filter Tabs */}
          <div
            role="tablist"
            aria-label="Filter by meal slot"
            className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
          >
            {(['all', ...MEAL_ORDER] as const).map((meal) => {
              const active = selectedMeal === meal;
              const label = meal === 'all' ? 'All Meals' : MEAL_LABELS[meal];
              return (
                <button
                  key={meal}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedMeal(meal)}
                  className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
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

          {/* Dietary Filter */}
          <div
            role="group"
            aria-label="Filter by dietary preference"
            className="flex items-center gap-1 self-start rounded-lg bg-slate-100 p-1 md:self-auto"
          >
            {(
              [
                { value: 'all', label: 'All' },
                { value: 'veg', label: 'Veg' },
                { value: 'non-veg', label: 'Non-veg' },
              ] as const
            ).map((option) => {
              const active = dietaryFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setDietaryFilter(option.value)}
                  className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* Search Input */}
          <div className="relative flex-1 sm:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search dishes..."
              aria-label="Search menu dishes"
              className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {filteredItems.length}{' '}
              {filteredItems.length === 1 ? 'dish' : 'dishes'}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="font-medium text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>

        {/* Optional day selector when published menu contains multiple days */}
        {availableDays.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => setSelectedDay('all')}
              className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selectedDay === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              All Days
            </button>
            {availableDays.map((day) => (
              <button
                key={day}
                type="button"
                onClick={() => setSelectedDay(day)}
                className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  selectedDay === day
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {day}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Menu Content */}
      {loading ? (
        <div className="grid gap-5 md:grid-cols-2" aria-busy="true">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white p-6"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <UtensilsCrossed
            className="mx-auto h-7 w-7 text-slate-400"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No menu published yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Once mess staff publish the menu or seed sample dishes via{' '}
            <span className="font-mono text-xs">supabase/seed.sql</span>, every
            meal slot will appear here.
          </p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            No dishes match your current filters
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Try clearing your search or switching meal and dietary filters.
          </p>
          <button
            type="button"
            onClick={clearFilters}
            className="mt-4 inline-flex min-h-[38px] items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {MEAL_ORDER.map((meal) => {
            const mealItems = groupedByMeal[meal];
            if (selectedMeal !== 'all' && selectedMeal !== meal) return null;
            if (mealItems.length === 0) return null;

            return (
              <section
                key={meal}
                aria-labelledby={`meal-${meal}-heading`}
                className={`rounded-xl border border-slate-200 bg-white p-6 ${
                  selectedMeal !== 'all' ? 'md:col-span-2' : ''
                }`}
              >
                <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <h2
                      id={`meal-${meal}-heading`}
                      className="text-base font-semibold text-slate-900"
                    >
                      {MEAL_LABELS[meal]}
                    </h2>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-500">
                      {MEAL_TIMES[meal]}
                    </p>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-500">
                    {mealItems.length}{' '}
                    {mealItems.length === 1 ? 'item' : 'items'}
                  </span>
                </div>

                <ul className="mt-2 divide-y divide-slate-100">
                  {mealItems.map((dish) => (
                    <li
                      key={dish.id}
                      className="flex items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900">{dish.name}</p>
                        {dish.dayLabel && (
                          <p className="mt-0.5 text-xs text-slate-500">
                            {dish.dayLabel}
                          </p>
                        )}
                      </div>
                      {dish.isVeg !== null && (
                        <span
                          className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                            dish.isVeg ? 'text-emerald-700' : 'text-amber-800'
                          }`}
                        >
                          {dish.isVeg ? 'Veg' : 'Non-veg'}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {/* Helpful actions footer */}
      {onNavigate && (
        <section className="grid gap-4 border-t border-slate-200 pt-6 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate('voting')}
            className="group flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-800 group-hover:bg-indigo-50 group-hover:text-indigo-700">
                <Vote className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Vote on next week&apos;s dishes
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Help mess staff choose popular meals.
                </p>
              </div>
            </div>
            <ArrowRight
              className="h-4 w-4 shrink-0 text-slate-400 group-hover:translate-x-0.5 group-hover:text-indigo-700"
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('feedback')}
            className="group flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <div className="flex items-center gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-800 group-hover:bg-indigo-50 group-hover:text-indigo-700">
                <ClipboardList className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Share mess feedback
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Rate meal quality or leave a suggestion.
                </p>
              </div>
            </div>
            <ArrowRight
              className="h-4 w-4 shrink-0 text-slate-400 group-hover:translate-x-0.5 group-hover:text-indigo-700"
              aria-hidden="true"
            />
          </button>
        </section>
      )}
    </div>
  );
}
