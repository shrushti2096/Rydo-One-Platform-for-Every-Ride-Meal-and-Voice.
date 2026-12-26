import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  Check,
  Clock,
  Copy,
  ListChecks,
  Loader2,
  MessageSquareHeart,
  MessageSquareText,
  RefreshCw,
  Send,
  Trophy,
  User,
  UtensilsCrossed,
  Vote,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import {
  MEAL_LABELS,
  MEAL_ORDER,
  MEAL_TIMES,
  MESS_SQL_SETUP,
  formatCountdown,
  getTodayIsoDate,
  getTodayWeekdayName,
  isMissingTableError,
  normalizeMealType,
  type MealType,
} from '../../lib/mess';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface MessHomeProps {
  onOpenDishes?: () => void;
  onOpenResults?: () => void;
  onOpenPublishMenu?: () => void;
  onOpenFeedback?: () => void;
  onOpenProfile?: () => void;
  onOpenBoard?: () => void;
  onSignOut?: () => void;
}

interface MenuItemRow {
  id?: string | number;
  menu_date?: string | null;
  day_of_week?: string | null;
  meal_type?: string | null;
  dish_name?: string | null;
  is_veg?: boolean | null;
}

interface DishRow {
  id?: string | number;
  name?: string | null;
  meal_type?: string | null;
  is_veg?: boolean | null;
  active?: boolean | null;
}

interface VotingPollRow {
  id: string | number;
  title?: string | null;
  closes_at?: string | null;
  is_open?: boolean | null;
}

interface VoteRow {
  dish_id?: string | number | null;
  dish_name?: string | null;
  meal_type?: string | null;
}

interface TodayMenuEntry {
  id: string;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
}

interface RankedDish {
  key: string;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
  votes: number;
}

export default function MessHome({
  onOpenDishes,
  onOpenResults,
  onOpenPublishMenu,
  onOpenFeedback,
  onOpenProfile,
  onOpenBoard,
}: MessHomeProps) {
  const { user } = useAuth();

  const [todayMenu, setTodayMenu] = useState<TodayMenuEntry[]>([]);
  const [menuSource, setMenuSource] = useState<'today' | 'published' | 'dishes' | null>(null);
  const [activeDishCount, setActiveDishCount] = useState(0);
  const [totalDishCount, setTotalDishCount] = useState(0);
  const [poll, setPoll] = useState<VotingPollRow | null>(null);
  const [dishes, setDishes] = useState<DishRow[]>([]);
  const [votes, setVotes] = useState<VoteRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missingTables, setMissingTables] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadMessSummary = useCallback(async (isManualRefresh = false) => {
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
      const [menuRes, dishesRes, pollRes, votesRes] = await Promise.all([
        supabase
          .from('mess_menu')
          .select('id, menu_date, day_of_week, meal_type, dish_name, is_veg')
          .order('menu_date', { ascending: true }),
        supabase
          .from('dishes')
          .select('id, name, meal_type, is_veg, active')
          .order('meal_type', { ascending: true })
          .order('name', { ascending: true }),
        supabase
          .from('voting_polls')
          .select('id, title, closes_at, is_open')
          .order('closes_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('dish_votes')
          .select('dish_id, dish_name, meal_type'),
      ]);

      const anyMissing =
        isMissingTableError(menuRes.error) &&
        isMissingTableError(dishesRes.error);

      if (anyMissing) {
        setMissingTables(true);
        setTodayMenu([]);
        setDishes([]);
        setVotes([]);
        setPoll(null);
        setActiveDishCount(0);
        setTotalDishCount(0);
        setMenuSource(null);
        setLastUpdated(new Date());
        return;
      }

      setMissingTables(
        isMissingTableError(menuRes.error) ||
          isMissingTableError(dishesRes.error) ||
          isMissingTableError(pollRes.error) ||
          isMissingTableError(votesRes.error)
      );

      // Dishes
      const dishRows =
        !dishesRes.error && Array.isArray(dishesRes.data)
          ? (dishesRes.data as DishRow[])
          : [];
      setDishes(dishRows);
      setTotalDishCount(dishRows.length);
      setActiveDishCount(dishRows.filter((d) => d.active !== false).length);

      // Today's menu: prefer mess_menu rows matching today's date or weekday,
      // then fall back to any published mess_menu rows, then active dishes.
      const menuRows =
        !menuRes.error && Array.isArray(menuRes.data)
          ? (menuRes.data as MenuItemRow[])
          : [];

      const todayIso = getTodayIsoDate();
      const todayWeekday = getTodayWeekdayName().toLowerCase();

      const matchingToday = menuRows.filter((row) => {
        if (row.menu_date && row.menu_date.slice(0, 10) === todayIso) {
          return true;
        }
        if (
          row.day_of_week &&
          row.day_of_week.trim().toLowerCase().startsWith(todayWeekday.slice(0, 3))
        ) {
          return true;
        }
        return false;
      });

      if (matchingToday.length > 0) {
        setTodayMenu(
          matchingToday
            .filter((r) => Boolean(r.dish_name?.trim()))
            .map((r, idx) => ({
              id: String(r.id ?? `today-${idx}`),
              name: r.dish_name!.trim(),
              mealType: normalizeMealType(r.meal_type),
              isVeg: typeof r.is_veg === 'boolean' ? r.is_veg : null,
            }))
        );
        setMenuSource('today');
      } else if (menuRows.length > 0) {
        setTodayMenu(
          menuRows
            .filter((r) => Boolean(r.dish_name?.trim()))
            .slice(0, 16)
            .map((r, idx) => ({
              id: String(r.id ?? `pub-${idx}`),
              name: r.dish_name!.trim(),
              mealType: normalizeMealType(r.meal_type),
              isVeg: typeof r.is_veg === 'boolean' ? r.is_veg : null,
            }))
        );
        setMenuSource('published');
      } else {
        setTodayMenu(
          dishRows
            .filter((d) => d.active !== false && Boolean(d.name?.trim()))
            .map((d, idx) => ({
              id: String(d.id ?? `dish-${idx}`),
              name: d.name!.trim(),
              mealType: normalizeMealType(d.meal_type),
              isVeg: typeof d.is_veg === 'boolean' ? d.is_veg : null,
            }))
        );
        setMenuSource('dishes');
      }

      // Voting poll
      if (!pollRes.error && pollRes.data) {
        setPoll(pollRes.data as VotingPollRow);
      } else {
        setPoll(null);
      }

      // Votes
      if (!votesRes.error && Array.isArray(votesRes.data)) {
        setVotes(votesRes.data as VoteRow[]);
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
    void loadMessSummary(false);
  }, [loadMessSummary]);

  // Real-time subscriptions across menu, dishes, voting polls, and votes.
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('mess-home-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mess_menu' },
        () => void loadMessSummary(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dishes' },
        () => void loadMessSummary(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'voting_polls' },
        () => void loadMessSummary(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dish_votes' },
        () => void loadMessSummary(true)
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadMessSummary]);

  const deadlineMs = useMemo(() => {
    if (!poll?.closes_at) return null;
    const ms = new Date(poll.closes_at).getTime();
    return Number.isNaN(ms) ? null : ms;
  }, [poll?.closes_at]);

  useEffect(() => {
    if (deadlineMs === null) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [deadlineMs]);

  const msRemaining = deadlineMs !== null ? deadlineMs - nowMs : null;
  const isVotingClosed =
    poll?.is_open === false || (msRemaining !== null && msRemaining <= 0);

  const groupedTodayMenu = useMemo(() => {
    const groups: Record<MealType, TodayMenuEntry[]> = {
      breakfast: [],
      lunch: [],
      snacks: [],
      dinner: [],
    };
    for (const item of todayMenu) {
      groups[item.mealType].push(item);
    }
    return groups;
  }, [todayMenu]);

  const votingSummaryByMeal = useMemo(() => {
    const dishLookup = new Map<string, { name: string; mealType: MealType; isVeg: boolean | null }>();
    for (const d of dishes) {
      if (!d.name) continue;
      const entry = {
        name: d.name.trim(),
        mealType: normalizeMealType(d.meal_type),
        isVeg: typeof d.is_veg === 'boolean' ? d.is_veg : null,
      };
      if (d.id !== undefined && d.id !== null) {
        dishLookup.set(String(d.id), entry);
      }
      dishLookup.set(`name:${entry.name.toLowerCase()}`, entry);
    }

    const counters = new Map<string, RankedDish>();
    for (const vote of votes) {
      const idKey =
        vote.dish_id !== undefined && vote.dish_id !== null
          ? String(vote.dish_id)
          : null;
      const nameClean = vote.dish_name?.trim() || '';
      const meta =
        (idKey && dishLookup.get(idKey)) ||
        (nameClean && dishLookup.get(`name:${nameClean.toLowerCase()}`)) ||
        null;

      const key = idKey ?? (nameClean ? `name:${nameClean.toLowerCase()}` : '');
      if (!key) continue;

      const existing = counters.get(key) ?? {
        key,
        name: meta?.name || nameClean || 'Unnamed dish',
        mealType: meta?.mealType || normalizeMealType(vote.meal_type),
        isVeg: meta?.isVeg ?? null,
        votes: 0,
      };
      existing.votes += 1;
      counters.set(key, existing);
    }

    const grouped: Record<MealType, { total: number; dishes: RankedDish[] }> = {
      breakfast: { total: 0, dishes: [] },
      lunch: { total: 0, dishes: [] },
      snacks: { total: 0, dishes: [] },
      dinner: { total: 0, dishes: [] },
    };

    for (const item of counters.values()) {
      grouped[item.mealType].total += item.votes;
      grouped[item.mealType].dishes.push(item);
    }

    for (const meal of MEAL_ORDER) {
      grouped[meal].dishes.sort(
        (a, b) => b.votes - a.votes || a.name.localeCompare(b.name)
      );
    }

    return grouped;
  }, [dishes, votes]);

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
            <span className="mx-1.5 text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="font-normal normal-case tracking-normal text-slate-500">
              {getTodayWeekdayName()}
            </span>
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
            Today&apos;s Menu &amp; Voting Summary
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {user ? `Signed in as ${user.fullName}. ` : ''}Monitor today&apos;s
            meals and watch student dish votes update live.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadMessSummary(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {onOpenDishes && (
            <button
              type="button"
              onClick={onOpenDishes}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <ListChecks className="h-4 w-4" aria-hidden="true" />
              <span>Manage Dishes</span>
            </button>
          )}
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

      {missingTables && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">
              Some mess tables are not set up in Supabase yet
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run <span className="font-mono">006_mess.sql</span> in your
              Supabase SQL Editor to enable live menus, dish options, polls, and
              votes.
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

      {/* KPI Cards */}
      <section
        aria-label="Mess summary metrics"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Menu Items</p>
            <UtensilsCrossed className="h-4 w-4 text-indigo-700" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              todayMenu.length
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {menuSource === 'today'
              ? "Today's scheduled menu"
              : menuSource === 'published'
                ? 'Latest published menu'
                : 'Showing active dish options'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Active Dishes</p>
            <ListChecks className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              activeDishCount
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loading ? '—' : `${totalDishCount} total in catalog`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Total Votes</p>
            <Vote className="h-4 w-4 text-indigo-700" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              votes.length
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Updating live from student ballots
          </p>
        </div>

        <div
          className={`rounded-xl border p-5 ${
            !loading && isVotingClosed
              ? 'border-rose-200 bg-rose-50/70'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p
              className={`text-xs font-medium ${
                !loading && isVotingClosed ? 'text-rose-800' : 'text-slate-500'
              }`}
            >
              Voting Status
            </p>
            <Clock
              className={`h-4 w-4 ${
                !loading && isVotingClosed ? 'text-rose-600' : 'text-emerald-600'
              }`}
              aria-hidden="true"
            />
          </div>
          <p
            className={`mt-2 text-xl font-semibold tracking-tight tabular-nums ${
              !loading && isVotingClosed ? 'text-rose-900' : 'text-slate-900'
            }`}
          >
            {loading
              ? '—'
              : isVotingClosed
                ? 'Closed'
                : msRemaining !== null
                  ? formatCountdown(msRemaining)
                  : 'Open'}
          </p>
          <p
            className={`mt-1 truncate text-xs ${
              !loading && isVotingClosed ? 'text-rose-700' : 'text-slate-500'
            }`}
          >
            {poll?.title ?? 'No deadline set yet'}
          </p>
        </div>
      </section>

      {/* Main Content Grid */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Today's Menu */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Today&apos;s Menu
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {menuSource === 'today'
                  ? `Scheduled items for ${getTodayWeekdayName()}.`
                  : menuSource === 'published'
                    ? 'No date-specific menu for today; showing published schedule.'
                    : 'Active dishes currently available.'}
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500">
              {todayMenu.length} {todayMenu.length === 1 ? 'item' : 'items'}
            </span>
          </div>

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="h-16 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : todayMenu.length === 0 ? (
            <div className="py-10 text-center">
              <UtensilsCrossed className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-slate-900">
                No menu items yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Add dishes in Manage Dishes to populate options right away.
              </p>
              {onOpenDishes && (
                <button
                  type="button"
                  onClick={onOpenDishes}
                  className="mt-4 inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
                >
                  <span>Manage Dishes</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {MEAL_ORDER.map((meal) => {
                const mealItems = groupedTodayMenu[meal];
                if (mealItems.length === 0) return null;
                return (
                  <div
                    key={meal}
                    className="rounded-lg border border-slate-200 bg-slate-50/60 p-4"
                  >
                    <div className="flex items-baseline justify-between gap-2 pb-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {MEAL_LABELS[meal]}
                      </h3>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        {MEAL_TIMES[meal]}
                      </span>
                    </div>
                    <ul className="divide-y divide-slate-200/70">
                      {mealItems.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-3 py-2 text-sm"
                        >
                          <span className="truncate text-slate-800">
                            {item.name}
                          </span>
                          {item.isVeg !== null && (
                            <span
                              className={`shrink-0 text-xs font-medium ${
                                item.isVeg ? 'text-emerald-700' : 'text-amber-800'
                              }`}
                            >
                              {item.isVeg ? 'Veg' : 'Non-veg'}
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
        </section>

        {/* Live Voting Summary */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6">
          <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Live Voting Summary
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Leading dishes per meal slot from student votes.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500">
              {votes.length} {votes.length === 1 ? 'vote' : 'votes'}
            </span>
          </div>

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="h-20 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : votes.length === 0 ? (
            <div className="py-10 text-center">
              <Vote className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-slate-900">
                No votes recorded yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                As soon as students vote on dishes, live rankings will appear
                here automatically.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-5">
              {MEAL_ORDER.map((meal) => {
                const slot = votingSummaryByMeal[meal];
                if (slot.dishes.length === 0) return null;
                const topVotes = slot.dishes[0]?.votes ?? 0;

                return (
                  <div key={meal} className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        {MEAL_LABELS[meal]}
                      </h3>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        {slot.total} {slot.total === 1 ? 'vote' : 'votes'}
                      </span>
                    </div>

                    <ul className="space-y-2.5">
                      {slot.dishes.slice(0, 4).map((dish, idx) => {
                        const pct =
                          slot.total > 0
                            ? Math.round((dish.votes / slot.total) * 100)
                            : 0;
                        const isLeader = idx === 0 && topVotes > 0;

                        return (
                          <li key={dish.key} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-slate-800">
                                {isLeader && (
                                  <Trophy
                                    className="h-3.5 w-3.5 shrink-0 text-amber-500"
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="truncate">{dish.name}</span>
                              </span>
                              <span className="shrink-0 font-mono tabular-nums text-slate-600">
                                <span className="font-semibold text-slate-900">
                                  {dish.votes}
                                </span>{' '}
                                ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  isLeader ? 'bg-indigo-600' : 'bg-slate-400'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          {(onOpenDishes ||
            onOpenResults ||
            onOpenPublishMenu ||
            onOpenFeedback ||
            onOpenBoard ||
            onOpenProfile) && (
            <div className="mt-6 flex flex-col gap-2.5 border-t border-slate-200 pt-4">
              {onOpenResults && (
                <button
                  type="button"
                  onClick={onOpenResults}
                  className="flex min-h-[40px] w-full cursor-pointer items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-medium text-indigo-900 transition-colors hover:bg-indigo-100"
                >
                  <span className="inline-flex items-center gap-2">
                    <BarChart3 className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
                    <span>View full voting results</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
                </button>
              )}
              {onOpenPublishMenu && (
                <button
                  type="button"
                  onClick={onOpenPublishMenu}
                  className="flex min-h-[40px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
                >
                  <span className="inline-flex items-center gap-2">
                    <Send className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Publish final menu</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                </button>
              )}
              {onOpenFeedback && (
                <button
                  type="button"
                  onClick={onOpenFeedback}
                  className="flex min-h-[40px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
                >
                  <span className="inline-flex items-center gap-2">
                    <MessageSquareHeart className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Anonymous food feedback</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                </button>
              )}
              {onOpenDishes && (
                <button
                  type="button"
                  onClick={onOpenDishes}
                  className="flex min-h-[40px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
                >
                  <span className="inline-flex items-center gap-2">
                    <ListChecks className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Add dishes &amp; set voting deadline</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                </button>
              )}
              {onOpenBoard && (
                <button
                  type="button"
                  onClick={onOpenBoard}
                  className="flex min-h-[40px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
                >
                  <span className="inline-flex items-center gap-2">
                    <MessageSquareText className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Public Complaint Board</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                </button>
              )}
              {onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="flex min-h-[40px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
                >
                  <span className="inline-flex items-center gap-2">
                    <User className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>My Profile</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
