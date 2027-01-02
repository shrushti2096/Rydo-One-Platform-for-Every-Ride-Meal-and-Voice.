import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  ListChecks,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Trophy,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { TomorrowMenuNotification } from '../../components/TomorrowMenuNotification';
import { broadcastTomorrowMenuPublished } from '../../hooks/useTomorrowMenu';
import {
  MEAL_LABELS,
  MEAL_ORDER,
  MEAL_TIMES,
  MESS_SQL_SETUP,
  buildMenuNotificationSummary,
  getTodayIsoDate,
  getTodayIstDate,
  getTomorrowIstDate,
  isMissingTableError,
  normalizeMealType,
  type MealType,
} from '../../lib/mess';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface MessPublishMenuProps {
  onBackToHome?: () => void;
  onOpenResults?: () => void;
  onOpenDishes?: () => void;
}

interface DishRow {
  id: string;
  name: string;
  meal_type: string;
  is_veg?: boolean | null;
  active?: boolean | null;
}

interface VoteTotalRow {
  dish_id: string | null;
  meal_type: string | null;
  vote_count: number | string;
}

interface PublishedMenuRow {
  id: string;
  menu_date?: string | null;
  day_of_week?: string | null;
  meal_type?: string | null;
  dish_name?: string | null;
  is_veg?: boolean | null;
  created_at?: string | null;
}

interface DraftItem {
  id: string;
  name: string;
  isVeg: boolean;
}

type DraftMap = Record<MealType, DraftItem[]>;

function emptyDraft(): DraftMap {
  return {
    breakfast: [],
    lunch: [],
    snacks: [],
    dinner: [],
  };
}

function getWeekdayForIsoDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return '';
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(date);
}

function formatDisplayDate(isoDate?: string | null, dayFallback?: string | null): string {
  if (isoDate) {
    const parts = isoDate.slice(0, 10).split('-').map(Number);
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      const d = new Date(parts[0], parts[1] - 1, parts[2]);
      if (!Number.isNaN(d.getTime())) {
        return new Intl.DateTimeFormat('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }).format(d);
      }
    }
    return isoDate.slice(0, 10);
  }
  return dayFallback?.trim() || 'Unscheduled';
}

export default function MessPublishMenu({
  onBackToHome,
  onOpenResults,
  onOpenDishes,
}: MessPublishMenuProps) {
  const [menuDate, setMenuDate] = useState<string>(getTodayIsoDate);
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [draft, setDraft] = useState<DraftMap>(emptyDraft);

  const [customNames, setCustomNames] = useState<Record<MealType, string>>({
    breakfast: '',
    lunch: '',
    snacks: '',
    dinner: '',
  });
  const [customVeg, setCustomVeg] = useState<Record<MealType, boolean>>({
    breakfast: true,
    lunch: true,
    snacks: true,
    dinner: true,
  });

  const [dishes, setDishes] = useState<DishRow[]>([]);
  const [votes, setVotes] = useState<VoteTotalRow[]>([]);
  const [publishedRows, setPublishedRows] = useState<PublishedMenuRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [confirmDeleteDate, setConfirmDeleteDate] = useState<string | null>(null);
  const [deletingDate, setDeletingDate] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [missingTables, setMissingTables] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const dayOfWeek = useMemo(() => getWeekdayForIsoDate(menuDate), [menuDate]);

  const loadData = useCallback(async (isManualRefresh = false) => {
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
      const [menuRes, dishesRes, votesRes] = await Promise.all([
        supabase
          .from('mess_menu')
          .select('id, menu_date, day_of_week, meal_type, dish_name, is_veg, created_at')
          .order('menu_date', { ascending: false })
          .order('meal_type', { ascending: true }),
        supabase
          .from('dishes')
          .select('id, name, meal_type, is_veg, active')
          .eq('active', true)
          .order('meal_type', { ascending: true })
          .order('name', { ascending: true }),
        supabase.rpc('get_dish_vote_totals', { p_poll_id: null }),
      ]);

      const menuMissing = isMissingTableError(menuRes.error);
      setMissingTables(menuMissing || isMissingTableError(dishesRes.error));

      if (!menuRes.error && Array.isArray(menuRes.data)) {
        setPublishedRows(menuRes.data as PublishedMenuRow[]);
      } else if (menuMissing) {
        setPublishedRows([]);
      } else if (menuRes.error) {
        setError(menuRes.error.message || 'Could not load published menus.');
      }

      if (!dishesRes.error && Array.isArray(dishesRes.data)) {
        setDishes(dishesRes.data as DishRow[]);
      } else {
        setDishes([]);
      }

      if (!votesRes.error && Array.isArray(votesRes.data)) {
        setVotes(votesRes.data as VoteTotalRow[]);
      } else {
        setVotes([]);
      }

      setLastUpdated(new Date());
    } catch {
      setError(
        'Unable to reach Supabase right now. Check your connection and try again.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('mess-publish-menu-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mess_menu' },
        () => void loadData(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dishes' },
        () => void loadData(true)
      )
      .subscribe();

    const votesChannel = supabase
      .channel('mess-votes-live')
      .on('broadcast', { event: 'vote_cast' }, () => void loadData(true))
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
      void supabase.removeChannel(votesChannel);
    };
  }, [loadData]);

  // Vote counts indexed strictly by dish_id from staff-only aggregate RPC.
  const voteByDishId = useMemo(() => {
    const byId = new Map<string, number>();
    for (const v of votes) {
      if (!v.dish_id) continue;
      const key = String(v.dish_id);
      byId.set(key, (byId.get(key) ?? 0) + (Number(v.vote_count) || 0));
    }
    return byId;
  }, [votes]);

  const activeDishesByMeal = useMemo(() => {
    const map: Record<MealType, Array<DishRow & { voteCount: number }>> = {
      breakfast: [],
      lunch: [],
      snacks: [],
      dinner: [],
    };
    for (const d of dishes) {
      const meal = normalizeMealType(d.meal_type);
      const count = voteByDishId.get(String(d.id)) ?? 0;
      map[meal].push({ ...d, voteCount: count });
    }
    for (const meal of MEAL_ORDER) {
      map[meal].sort(
        (a, b) => b.voteCount - a.voteCount || a.name.localeCompare(b.name)
      );
    }
    return map;
  }, [dishes, voteByDishId]);

  const existingForSelectedDate = useMemo(
    () =>
      publishedRows.filter(
        (row) => row.menu_date && row.menu_date.slice(0, 10) === menuDate
      ),
    [publishedRows, menuDate]
  );

  const groupedPublished = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        menuDate: string | null;
        dayLabel: string;
        meals: Record<MealType, PublishedMenuRow[]>;
        total: number;
      }
    >();

    for (const row of publishedRows) {
      if (!row.dish_name?.trim()) continue;
      const dateKey = row.menu_date ? row.menu_date.slice(0, 10) : '';
      const groupKey = dateKey || `day:${row.day_of_week?.trim() || 'unscheduled'}`;

      if (!map.has(groupKey)) {
        map.set(groupKey, {
          key: groupKey,
          menuDate: dateKey || null,
          dayLabel: formatDisplayDate(row.menu_date, row.day_of_week),
          meals: { breakfast: [], lunch: [], snacks: [], dinner: [] },
          total: 0,
        });
      }

      const group = map.get(groupKey)!;
      const meal = normalizeMealType(row.meal_type);
      group.meals[meal].push(row);
      group.total += 1;
    }

    return Array.from(map.values());
  }, [publishedRows]);

  const totalDraftCount = MEAL_ORDER.reduce(
    (sum, meal) => sum + draft[meal].length,
    0
  );

  const todayIst = getTodayIstDate();
  const tomorrowIst = getTomorrowIstDate();

  const draftPreviewSummary = useMemo(() => {
    if (totalDraftCount === 0) return null;
    const rows = MEAL_ORDER.flatMap((meal) =>
      draft[meal].map((item) => ({
        id: item.id,
        menu_date: menuDate,
        meal_type: meal,
        dish_name: item.name,
        is_veg: item.isVeg,
      }))
    );
    return buildMenuNotificationSummary(rows, menuDate);
  }, [draft, menuDate, totalDraftCount]);

  function addItemToDraft(meal: MealType, name: string, isVeg: boolean) {
    const clean = name.trim();
    if (!clean) return;
    setNotice(null);
    setError(null);
    setDraft((prev) => {
      const exists = prev[meal].some(
        (item) => item.name.toLowerCase() === clean.toLowerCase()
      );
      if (exists) return prev;
      return {
        ...prev,
        [meal]: [
          ...prev[meal],
          { id: `${meal}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: clean, isVeg },
        ],
      };
    });
  }

  function toggleCatalogDish(meal: MealType, dish: DishRow) {
    setNotice(null);
    setError(null);
    const clean = dish.name.trim();
    setDraft((prev) => {
      const existing = prev[meal].find(
        (item) => item.name.toLowerCase() === clean.toLowerCase()
      );
      if (existing) {
        return {
          ...prev,
          [meal]: prev[meal].filter((item) => item.id !== existing.id),
        };
      }
      return {
        ...prev,
        [meal]: [
          ...prev[meal],
          {
            id: `dish-${dish.id}`,
            name: clean,
            isVeg: dish.is_veg !== false,
          },
        ],
      };
    });
  }

  function removeDraftItem(meal: MealType, itemId: string) {
    setDraft((prev) => ({
      ...prev,
      [meal]: prev[meal].filter((item) => item.id !== itemId),
    }));
  }

  function handleAddCustomDish(event: FormEvent<HTMLFormElement>, meal: MealType) {
    event.preventDefault();
    const raw = customNames[meal].trim();
    if (!raw) return;
    addItemToDraft(meal, raw, customVeg[meal]);
    setCustomNames((prev) => ({ ...prev, [meal]: '' }));
  }

  function handleLoadWinners() {
    setNotice(null);
    setError(null);
    const next = emptyDraft();
    let loadedCount = 0;

    for (const meal of MEAL_ORDER) {
      const slotDishes = activeDishesByMeal[meal];
      const topVotes = slotDishes[0]?.voteCount ?? 0;
      if (topVotes > 0) {
        const winners = slotDishes.filter((d) => d.voteCount === topVotes).slice(0, 2);
        for (const w of winners) {
          next[meal].push({
            id: `win-${w.id}`,
            name: w.name.trim(),
            isVeg: w.is_veg !== false,
          });
          loadedCount += 1;
        }
      }
    }

    if (loadedCount === 0) {
      setError('No student votes recorded yet to load winners from.');
      return;
    }

    setDraft(next);
    setNotice(
      `Loaded ${loadedCount} top-voted ${loadedCount === 1 ? 'dish' : 'dishes'} into your menu draft.`
    );
  }

  function handleLoadExistingForDate() {
    if (existingForSelectedDate.length === 0) return;
    const next = emptyDraft();
    for (const row of existingForSelectedDate) {
      if (!row.dish_name?.trim()) continue;
      const meal = normalizeMealType(row.meal_type);
      next[meal].push({
        id: `existing-${row.id}`,
        name: row.dish_name.trim(),
        isVeg: row.is_veg !== false,
      });
    }
    setDraft(next);
    setNotice(`Loaded the currently published menu for ${formatDisplayDate(menuDate)}.`);
  }

  async function handlePublishMenu() {
    if (!menuDate) {
      setError('Please select a date for the menu.');
      return;
    }
    if (totalDraftCount === 0) {
      setError('Add at least one dish to any meal slot before publishing.');
      return;
    }

    setPublishing(true);
    setError(null);
    setNotice(null);

    try {
      if (replaceExisting && existingForSelectedDate.length > 0) {
        const { error: deleteErr } = await supabase
          .from('mess_menu')
          .delete()
          .eq('menu_date', menuDate);

        if (deleteErr) {
          if (isMissingTableError(deleteErr)) {
            setMissingTables(true);
          }
          setError(
            deleteErr.message ||
              'Could not replace the existing menu for this date. Check your role permissions.'
          );
          return;
        }
      }

      const payload = MEAL_ORDER.flatMap((meal) =>
        draft[meal].map((item) => ({
          menu_date: menuDate,
          day_of_week: dayOfWeek || null,
          meal_type: meal,
          dish_name: item.name,
          is_veg: item.isVeg,
        }))
      );

      const { error: insertErr } = await supabase
        .from('mess_menu')
        .insert(payload);

      if (insertErr) {
        if (isMissingTableError(insertErr)) {
          setMissingTables(true);
        }
        setError(
          insertErr.message ||
            'Could not publish the menu. Ensure your account has mess staff access.'
        );
        return;
      }

      setDraft(emptyDraft());
      void broadcastTomorrowMenuPublished(menuDate);
      setNotice(
        menuDate === tomorrowIst
          ? `Published tomorrow's menu (${payload.length} ${payload.length === 1 ? 'dish' : 'dishes'}) for ${formatDisplayDate(menuDate)}. Students and the warden have been notified live.`
          : `Published ${payload.length} ${payload.length === 1 ? 'dish' : 'dishes'} for ${formatDisplayDate(menuDate)}. Students and the warden can see it live right now.`
      );
      await loadData(true);
    } catch {
      setError('Unable to publish menu right now. Please try again.');
    } finally {
      setPublishing(false);
    }
  }

  async function handleDeletePublishedItem(id: string) {
    setDeletingItemId(id);
    setError(null);
    try {
      const { error: delErr } = await supabase
        .from('mess_menu')
        .delete()
        .eq('id', id);

      if (delErr) {
        setError(delErr.message || 'Could not remove that menu item.');
        return;
      }

      setPublishedRows((prev) => prev.filter((row) => row.id !== id));
    } catch {
      setError('Unable to remove menu item right now.');
    } finally {
      setDeletingItemId(null);
    }
  }

  async function handleDeletePublishedDate(dateIso: string) {
    setDeletingDate(dateIso);
    setError(null);
    try {
      const { error: delErr } = await supabase
        .from('mess_menu')
        .delete()
        .eq('menu_date', dateIso);

      if (delErr) {
        setError(delErr.message || 'Could not delete the menu for that date.');
        return;
      }

      setPublishedRows((prev) =>
        prev.filter((row) => row.menu_date?.slice(0, 10) !== dateIso)
      );
      setConfirmDeleteDate(null);
      setNotice(`Removed published menu for ${formatDisplayDate(dateIso)}.`);
    } catch {
      setError('Unable to delete published menu right now.');
    } finally {
      setDeletingDate(null);
    }
  }

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(MESS_SQL_SETUP);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      setCopiedSql(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            Mess Staff Portal
            {lastUpdated && (
              <>
                <span className="mx-1.5 text-slate-400" aria-hidden="true">
                  ·
                </span>
                <span className="font-normal normal-case tracking-normal text-slate-500 tabular-nums">
                  Updated {lastUpdated.toLocaleTimeString()}
                </span>
              </>
            )}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Publish Menu
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Finalise meals from voting winners or dish options and publish
            straight to the student menu in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onBackToHome && (
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Mess Home
            </button>
          )}
          {onOpenResults && (
            <button
              type="button"
              onClick={onOpenResults}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Voting Results
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {missingTables && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">
              Mess tables are not set up in Supabase yet
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run <span className="font-mono">006_mess.sql</span> in your
              Supabase SQL Editor to publish menus live to students.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
          >
            {copiedSql ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                <span>SQL copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy SQL setup</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Composer Controls */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="space-y-1.5">
              <label
                htmlFor="publish-menu-date"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-700"
              >
                <CalendarDays className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
                <span>Menu date</span>
              </label>
              <input
                id="publish-menu-date"
                type="date"
                value={menuDate}
                onChange={(event) => {
                  setMenuDate(event.target.value);
                  setNotice(null);
                }}
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMenuDate(todayIst);
                    setNotice(null);
                  }}
                  className={`min-h-[32px] cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    menuDate === todayIst
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuDate(tomorrowIst);
                    setNotice(null);
                  }}
                  className={`min-h-[32px] cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    menuDate === tomorrowIst
                      ? 'bg-white text-amber-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tomorrow
                </button>
              </div>
              <p className="text-xs font-medium text-slate-500">
                {dayOfWeek || 'Choose date'}
              </p>
              {existingForSelectedDate.length > 0 && (
                <p className="text-xs text-amber-800">
                  · {existingForSelectedDate.length} item
                  {existingForSelectedDate.length === 1 ? '' : 's'} already
                  published
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleLoadWinners}
              disabled={loading || votes.length === 0}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-900 transition-colors hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
            >
              <Trophy className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
              <span>Load Voting Winners</span>
            </button>

            {existingForSelectedDate.length > 0 && (
              <button
                type="button"
                onClick={handleLoadExistingForDate}
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
              >
                <span>Edit Published Menu</span>
              </button>
            )}

            {totalDraftCount > 0 && (
              <button
                type="button"
                onClick={() => setDraft(emptyDraft())}
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
              >
                <span>Clear draft</span>
              </button>
            )}
          </div>
        </div>

        <label className="mt-4 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={replaceExisting}
            onChange={(event) => setReplaceExisting(event.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
          />
          <span>
            Replace any existing menu already published for{' '}
            <span className="font-medium">{formatDisplayDate(menuDate)}</span>
          </span>
        </label>
      </section>

      {/* Meal Slot Builders */}
      <section className="grid gap-5 md:grid-cols-2" aria-label="Menu draft builder">
        {MEAL_ORDER.map((meal) => {
          const mealDraft = draft[meal];
          const catalog = activeDishesByMeal[meal];

          return (
            <div
              key={meal}
              className="flex flex-col rounded-xl border border-slate-200 bg-white p-5"
            >
              <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {MEAL_LABELS[meal]}
                  </h2>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                    {MEAL_TIMES[meal]}
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {mealDraft.length} selected
                </span>
              </div>

              {/* Queued Draft Items */}
              <div className="mt-3 min-h-[52px]">
                {mealDraft.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-center text-xs text-slate-500">
                    Pick dishes below or add a custom item.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {mealDraft.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/70 px-3 py-2 text-sm"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium text-slate-900">
                            {item.name}
                          </span>
                          <span
                            className={`shrink-0 text-[11px] font-medium ${
                              item.isVeg ? 'text-emerald-700' : 'text-amber-800'
                            }`}
                          >
                            {item.isVeg ? 'Veg' : 'Non-veg'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeDraftItem(meal, item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-slate-500 hover:bg-white hover:text-rose-600"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Quick pick from active catalog */}
              {catalog.length > 0 && (
                <div className="mt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Available Dishes
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {catalog.map((dish, idx) => {
                      const picked = mealDraft.some(
                        (item) =>
                          item.name.toLowerCase() === dish.name.trim().toLowerCase()
                      );
                      const isTop = idx === 0 && dish.voteCount > 0;

                      return (
                        <button
                          key={dish.id}
                          type="button"
                          onClick={() => toggleCatalogDish(meal, dish)}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            picked
                              ? 'border-indigo-700 bg-indigo-700 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {isTop && (
                            <Trophy
                              className={`h-3 w-3 ${
                                picked ? 'text-amber-300' : 'text-amber-500'
                              }`}
                              aria-hidden="true"
                            />
                          )}
                          <span>{dish.name}</span>
                          {dish.voteCount > 0 && (
                            <span
                              className={`font-mono text-[10px] tabular-nums ${
                                picked ? 'text-indigo-200' : 'text-slate-500'
                              }`}
                            >
                              {dish.voteCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Custom dish adder */}
              <form
                onSubmit={(event) => handleAddCustomDish(event, meal)}
                className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3.5 sm:flex-nowrap"
              >
                <input
                  type="text"
                  value={customNames[meal]}
                  onChange={(event) =>
                    setCustomNames((prev) => ({
                      ...prev,
                      [meal]: event.target.value,
                    }))
                  }
                  placeholder={`Add ${MEAL_LABELS[meal].toLowerCase()} special...`}
                  aria-label={`Add custom ${MEAL_LABELS[meal]} dish`}
                  className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCustomVeg((prev) => ({ ...prev, [meal]: !prev[meal] }))
                  }
                  className={`min-h-[36px] shrink-0 cursor-pointer rounded-lg border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap ${
                    customVeg[meal]
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  {customVeg[meal] ? 'Veg' : 'Non-veg'}
                </button>
                <button
                  type="submit"
                  disabled={!customNames[meal].trim()}
                  className="inline-flex min-h-[36px] shrink-0 cursor-pointer items-center justify-center rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </form>
            </div>
          );
        })}
      </section>

      {/* Live Notification Preview for Students & Warden */}
      {draftPreviewSummary && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-600">
            Preview of the notification students and the warden will see when you publish:
          </p>
          <TomorrowMenuNotification
            summary={draftPreviewSummary}
            variant="card"
            kickerLabel="Notification preview"
            subtitle="Delivered live to Students and the Warden across Rydo as soon as you publish."
            defaultExpanded
          />
        </div>
      )}

      {/* Publish Action Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-slate-900">
            {totalDraftCount === 0
              ? 'Ready to build your menu'
              : `${totalDraftCount} ${totalDraftCount === 1 ? 'dish' : 'dishes'} queued for ${formatDisplayDate(menuDate)}`}
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            Published items appear immediately on Student Home, Mess Menu, and
            Warden Dashboard with a live notification alert.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handlePublishMenu()}
          disabled={publishing || totalDraftCount === 0}
          className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg bg-indigo-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 whitespace-nowrap"
        >
          {publishing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Publishing...</span>
            </>
          ) : (
            <>
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>
                Publish Menu
                {totalDraftCount > 0 ? ` (${totalDraftCount})` : ''}
              </span>
            </>
          )}
        </button>
      </div>

      {/* Currently Published Menus */}
      <section className="space-y-4 border-t border-slate-200 pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Published Schedule
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Menus currently live for students across all dates.
            </p>
          </div>
          {onOpenDishes && (
            <button
              type="button"
              onClick={onOpenDishes}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-indigo-700 hover:text-indigo-800 hover:underline"
            >
              <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Manage dish catalog</span>
            </button>
          )}
        </div>

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white"
              />
            ))}
          </div>
        ) : groupedPublished.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
            <UtensilsCrossed
              className="mx-auto h-6 w-6 text-slate-400"
              aria-hidden="true"
            />
            <p className="mt-2 text-sm font-medium text-slate-900">
              No published menus yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Select dishes above and click Publish Menu to go live.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedPublished.map((group) => {
              const isConfirming =
                group.menuDate !== null && confirmDeleteDate === group.menuDate;
              const isDeletingThisDate =
                group.menuDate !== null && deletingDate === group.menuDate;

              return (
                <article
                  key={group.key}
                  className="rounded-xl border border-slate-200 bg-white p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {group.dayLabel}
                      </h3>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500">
                        {group.total} {group.total === 1 ? 'dish' : 'dishes'} published
                      </p>
                    </div>

                    {group.menuDate && (
                      <div className="flex items-center gap-2">
                        {isConfirming ? (
                          <>
                            <span className="text-xs text-rose-700">
                              Delete entire day?
                            </span>
                            <button
                              type="button"
                              disabled={isDeletingThisDate}
                              onClick={() =>
                                void handleDeletePublishedDate(group.menuDate!)
                              }
                              className="cursor-pointer rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                            >
                              {isDeletingThisDate ? 'Deleting...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDate(null)}
                              className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuDate(group.menuDate!);
                                const next = emptyDraft();
                                for (const meal of MEAL_ORDER) {
                                  for (const r of group.meals[meal]) {
                                    next[meal].push({
                                      id: `edit-${r.id}`,
                                      name: r.dish_name!.trim(),
                                      isVeg: r.is_veg !== false,
                                    });
                                  }
                                }
                                setDraft(next);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Load to edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDate(group.menuDate)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>Remove</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {MEAL_ORDER.map((meal) => {
                      const items = group.meals[meal];
                      if (items.length === 0) return null;
                      return (
                        <div key={meal} className="space-y-1.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            {MEAL_LABELS[meal]}
                          </p>
                          <ul className="space-y-1">
                            {items.map((row) => (
                              <li
                                key={row.id}
                                className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-1.5 text-xs"
                              >
                                <span className="min-w-0 truncate text-slate-800">
                                  {row.dish_name}
                                </span>
                                <button
                                  type="button"
                                  disabled={deletingItemId === row.id}
                                  onClick={() => void handleDeletePublishedItem(row.id)}
                                  aria-label={`Remove ${row.dish_name}`}
                                  className="shrink-0 cursor-pointer text-slate-400 hover:text-rose-600 disabled:opacity-40"
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
