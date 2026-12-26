import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clock,
  Copy,
  ListChecks,
  Loader2,
  RefreshCw,
  Send,
  Trophy,
  UtensilsCrossed,
  Vote,
} from 'lucide-react';
import {
  MEAL_LABELS,
  MEAL_ORDER,
  MEAL_TIMES,
  MESS_SQL_SETUP,
  formatCountdown,
  isMissingTableError,
  normalizeMealType,
  type MealType,
} from '../../lib/mess';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface MessResultsProps {
  onBackToHome?: () => void;
  onOpenDishes?: () => void;
  onOpenPublishMenu?: () => void;
}

interface VotingPollRow {
  id: string;
  title?: string | null;
  closes_at?: string | null;
  is_open?: boolean | null;
}

interface DishRow {
  id: string;
  name?: string | null;
  meal_type?: string | null;
  is_veg?: boolean | null;
  active?: boolean | null;
}

interface VoteRow {
  id?: string | number;
  poll_id?: string | null;
  dish_id?: string | null;
  dish_name?: string | null;
  meal_type?: string | null;
  created_at?: string | null;
}

interface RankedDish {
  key: string;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
  votes: number;
  active: boolean;
}

type VoteScope = 'all' | 'latest';

export default function MessResults({
  onBackToHome,
  onOpenDishes,
  onOpenPublishMenu,
}: MessResultsProps) {
  const [polls, setPolls] = useState<VotingPollRow[]>([]);
  const [dishes, setDishes] = useState<DishRow[]>([]);
  const [votes, setVotes] = useState<VoteRow[]>([]);

  const [selectedMeal, setSelectedMeal] = useState<'all' | MealType>('all');
  const [voteScope, setVoteScope] = useState<VoteScope>('all');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missingTables, setMissingTables] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadResults = useCallback(async (isManualRefresh = false) => {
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
      const [pollsRes, dishesRes, votesRes] = await Promise.all([
        supabase
          .from('voting_polls')
          .select('id, title, closes_at, is_open')
          .order('closes_at', { ascending: false })
          .limit(5),
        supabase
          .from('dishes')
          .select('id, name, meal_type, is_veg, active')
          .order('meal_type', { ascending: true })
          .order('name', { ascending: true }),
        supabase
          .from('dish_votes')
          .select('id, poll_id, dish_id, dish_name, meal_type, created_at')
          .order('created_at', { ascending: false }),
      ]);

      const anyMissing =
        isMissingTableError(dishesRes.error) ||
        isMissingTableError(votesRes.error) ||
        isMissingTableError(pollsRes.error);
      setMissingTables(anyMissing);

      if (anyMissing && isMissingTableError(votesRes.error) && isMissingTableError(dishesRes.error)) {
        setPolls([]);
        setDishes([]);
        setVotes([]);
        setLastUpdated(new Date());
        return;
      }

      if (votesRes.error && !isMissingTableError(votesRes.error)) {
        setError(votesRes.error.message || 'Could not load voting results.');
        return;
      }

      setPolls(
        !pollsRes.error && Array.isArray(pollsRes.data)
          ? (pollsRes.data as VotingPollRow[])
          : []
      );
      setDishes(
        !dishesRes.error && Array.isArray(dishesRes.data)
          ? (dishesRes.data as DishRow[])
          : []
      );
      setVotes(
        !votesRes.error && Array.isArray(votesRes.data)
          ? (votesRes.data as VoteRow[])
          : []
      );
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
    void loadResults(false);
  }, [loadResults]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('mess-results-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'voting_polls' },
        () => void loadResults(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dishes' },
        () => void loadResults(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dish_votes' },
        () => void loadResults(true)
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadResults]);

  const latestPoll = polls[0] ?? null;

  const deadlineMs = useMemo(() => {
    if (!latestPoll?.closes_at) return null;
    const ms = new Date(latestPoll.closes_at).getTime();
    return Number.isNaN(ms) ? null : ms;
  }, [latestPoll?.closes_at]);

  useEffect(() => {
    if (deadlineMs === null) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadlineMs]);

  const msRemaining = deadlineMs !== null ? deadlineMs - nowMs : null;
  const isVotingClosed =
    latestPoll?.is_open === false || (msRemaining !== null && msRemaining <= 0);

  const scopedVotes = useMemo(() => {
    if (voteScope === 'latest' && latestPoll) {
      return votes.filter((v) => v.poll_id === latestPoll.id);
    }
    return votes;
  }, [votes, voteScope, latestPoll]);

  const resultsByMeal = useMemo(() => {
    const dishMeta = new Map<
      string,
      { name: string; mealType: MealType; isVeg: boolean | null; active: boolean }
    >();
    const counts = new Map<string, RankedDish>();

    for (const d of dishes) {
      if (!d.name?.trim()) continue;
      const meta = {
        name: d.name.trim(),
        mealType: normalizeMealType(d.meal_type),
        isVeg: typeof d.is_veg === 'boolean' ? d.is_veg : null,
        active: d.active !== false,
      };
      dishMeta.set(String(d.id), meta);
      dishMeta.set(`name:${meta.name.toLowerCase()}`, meta);

      // Seed active dishes so staff can also see 0-vote options.
      if (meta.active) {
        counts.set(String(d.id), {
          key: String(d.id),
          name: meta.name,
          mealType: meta.mealType,
          isVeg: meta.isVeg,
          votes: 0,
          active: true,
        });
      }
    }

    for (const v of scopedVotes) {
      const idKey =
        v.dish_id !== null && v.dish_id !== undefined ? String(v.dish_id) : null;
      const nameClean = v.dish_name?.trim() || '';
      const meta =
        (idKey && dishMeta.get(idKey)) ||
        (nameClean && dishMeta.get(`name:${nameClean.toLowerCase()}`)) ||
        null;

      const lookupKey =
        idKey && counts.has(idKey)
          ? idKey
          : meta
            ? Array.from(counts.entries()).find(
                ([, item]) => item.name.toLowerCase() === meta.name.toLowerCase()
              )?.[0] ?? (idKey ?? `name:${meta.name.toLowerCase()}`)
            : idKey ?? (nameClean ? `name:${nameClean.toLowerCase()}` : '');

      if (!lookupKey) continue;

      const existing = counts.get(lookupKey) ?? {
        key: lookupKey,
        name: meta?.name || nameClean || 'Unnamed dish',
        mealType: meta?.mealType || normalizeMealType(v.meal_type),
        isVeg: meta?.isVeg ?? null,
        votes: 0,
        active: meta?.active ?? false,
      };
      existing.votes += 1;
      counts.set(lookupKey, existing);
    }

    const grouped: Record<
      MealType,
      { total: number; topVotes: number; leaders: RankedDish[]; dishes: RankedDish[] }
    > = {
      breakfast: { total: 0, topVotes: 0, leaders: [], dishes: [] },
      lunch: { total: 0, topVotes: 0, leaders: [], dishes: [] },
      snacks: { total: 0, topVotes: 0, leaders: [], dishes: [] },
      dinner: { total: 0, topVotes: 0, leaders: [], dishes: [] },
    };

    for (const item of counts.values()) {
      grouped[item.mealType].total += item.votes;
      grouped[item.mealType].dishes.push(item);
    }

    for (const meal of MEAL_ORDER) {
      const slot = grouped[meal];
      slot.dishes.sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
      slot.topVotes = slot.dishes[0]?.votes ?? 0;
      slot.leaders =
        slot.topVotes > 0
          ? slot.dishes.filter((d) => d.votes === slot.topVotes)
          : [];
    }

    return grouped;
  }, [dishes, scopedVotes]);

  const summary = useMemo(() => {
    let totalVotes = 0;
    let mealsWithVotes = 0;
    let topDish: RankedDish | null = null;

    for (const meal of MEAL_ORDER) {
      const slot = resultsByMeal[meal];
      totalVotes += slot.total;
      if (slot.total > 0) mealsWithVotes += 1;
      const candidate = slot.dishes[0];
      if (candidate && candidate.votes > 0) {
        if (!topDish || candidate.votes > topDish.votes) {
          topDish = candidate;
        }
      }
    }

    return { totalVotes, mealsWithVotes, topDish };
  }, [resultsByMeal]);

  const latestPollVoteCount = useMemo(() => {
    if (!latestPoll) return 0;
    return votes.filter((v) => v.poll_id === latestPoll.id).length;
  }, [votes, latestPoll]);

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
            Voting Results
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            See live student vote counts per meal slot and identify winning dishes
            before publishing the menu.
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
          <button
            type="button"
            onClick={() => void loadResults(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          {onOpenPublishMenu && (
            <button
              type="button"
              onClick={onOpenPublishMenu}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Publish Menu</span>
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
              Mess voting tables are not set up in Supabase yet
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run <span className="font-mono">006_mess.sql</span> in your
              Supabase SQL Editor to collect and view live vote counts.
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

      {/* KPI Summary */}
      <section
        aria-label="Voting results metrics"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Total Votes</p>
            <Vote className="h-4 w-4 text-indigo-700" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              summary.totalVotes
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {voteScope === 'latest' && latestPoll
              ? latestPoll.title || 'Latest poll'
              : 'All recorded votes'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Top Dish Overall</p>
            <Trophy className="h-4 w-4 text-amber-500" aria-hidden="true" />
          </div>
          <p className="mt-2 truncate text-xl font-semibold tracking-tight text-slate-900">
            {loading ? '—' : summary.topDish ? summary.topDish.name : 'No votes yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loading || !summary.topDish
              ? 'Waiting for ballots'
              : `${MEAL_LABELS[summary.topDish.mealType]} · ${summary.topDish.votes} ${summary.topDish.votes === 1 ? 'vote' : 'votes'}`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Meals With Votes</p>
            <UtensilsCrossed className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? '—' : `${summary.mealsWithVotes} / ${MEAL_ORDER.length}`}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Breakfast, Lunch, Snacks &amp; Dinner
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
            {latestPoll?.closes_at
              ? `Deadline: ${new Date(latestPoll.closes_at).toLocaleString()}`
              : 'No deadline configured'}
          </p>
        </div>
      </section>

      {/* Leading Lineup Banner */}
      {!loading && summary.totalVotes > 0 && (
        <section className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-indigo-950">
                Current Winning Lineup
              </h2>
              <p className="mt-0.5 text-xs text-indigo-900/80">
                Highest-voted dish per meal slot based on live counts.
              </p>
            </div>
            {onOpenPublishMenu && (
              <button
                type="button"
                onClick={onOpenPublishMenu}
                className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-800 whitespace-nowrap"
              >
                <span>Load winners into Publish Menu</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {MEAL_ORDER.map((meal) => {
              const slot = resultsByMeal[meal];
              const hasTie = slot.leaders.length > 1;
              return (
                <div
                  key={meal}
                  className="rounded-lg border border-indigo-100 bg-white p-3.5"
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {MEAL_LABELS[meal]}
                  </p>
                  {slot.leaders.length === 0 ? (
                    <p className="mt-1 text-sm text-slate-400">No votes yet</p>
                  ) : (
                    <>
                      <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                        {slot.leaders.map((l) => l.name).join(' / ')}
                      </p>
                      <p className="mt-0.5 font-mono text-xs tabular-nums text-indigo-700">
                        {slot.topVotes} {slot.topVotes === 1 ? 'vote' : 'votes'}
                        {hasTie ? ' · Tie' : ''}
                      </p>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Filters Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 md:flex-row md:items-center md:justify-between">
        <div
          role="tablist"
          aria-label="Filter results by meal slot"
          className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
        >
          {(['all', ...MEAL_ORDER] as const).map((meal) => {
            const active = selectedMeal === meal;
            const count =
              meal === 'all' ? summary.totalVotes : resultsByMeal[meal].total;
            return (
              <button
                key={meal}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedMeal(meal)}
                className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{meal === 'all' ? 'All Meals' : MEAL_LABELS[meal]}</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {latestPoll && (
          <div
            role="group"
            aria-label="Filter vote scope"
            className="flex items-center gap-1 self-start rounded-lg bg-slate-100 p-1 md:self-auto"
          >
            <button
              type="button"
              onClick={() => setVoteScope('all')}
              className={`min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                voteScope === 'all'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All votes ({votes.length})
            </button>
            <button
              type="button"
              onClick={() => setVoteScope('latest')}
              className={`min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                voteScope === 'latest'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Latest poll ({latestPollVoteCount})
            </button>
          </div>
        )}
      </div>

      {/* Per-Meal Breakdown */}
      {loading ? (
        <div className="grid gap-5 md:grid-cols-2" aria-busy="true">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : dishes.length === 0 && scopedVotes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <Vote className="mx-auto h-7 w-7 text-slate-400" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No dishes or votes yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Add dish options in Manage Dishes and set a deadline so students can
            start voting.
          </p>
          {onOpenDishes && (
            <button
              type="button"
              onClick={onOpenDishes}
              className="mt-4 inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              <ListChecks className="h-4 w-4" aria-hidden="true" />
              <span>Manage Dishes</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {MEAL_ORDER.map((meal) => {
            if (selectedMeal !== 'all' && selectedMeal !== meal) return null;
            const slot = resultsByMeal[meal];

            return (
              <section
                key={meal}
                aria-labelledby={`results-${meal}-heading`}
                className={`rounded-xl border border-slate-200 bg-white p-6 ${
                  selectedMeal !== 'all' ? 'md:col-span-2' : ''
                }`}
              >
                <div className="flex items-baseline justify-between gap-2 border-b border-slate-200 pb-3.5">
                  <div>
                    <h2
                      id={`results-${meal}-heading`}
                      className="text-base font-semibold text-slate-900"
                    >
                      {MEAL_LABELS[meal]}
                    </h2>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-500">
                      {MEAL_TIMES[meal]}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {slot.total}
                    </span>
                    <span className="ml-1 text-xs text-slate-500">
                      {slot.total === 1 ? 'vote' : 'votes'}
                    </span>
                  </div>
                </div>

                {slot.dishes.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No dishes registered for {MEAL_LABELS[meal].toLowerCase()}.
                  </p>
                ) : (
                  <ul className="mt-4 space-y-4">
                    {slot.dishes.map((dish, idx) => {
                      const pct =
                        slot.total > 0
                          ? Math.round((dish.votes / slot.total) * 100)
                          : 0;
                      const isLeader = slot.topVotes > 0 && dish.votes === slot.topVotes;
                      const isTie = isLeader && slot.leaders.length > 1;

                      return (
                        <li key={dish.key} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="w-5 shrink-0 font-mono text-xs tabular-nums text-slate-400">
                                {idx + 1}.
                              </span>
                              {isLeader && (
                                <Trophy
                                  className="h-3.5 w-3.5 shrink-0 text-amber-500"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate text-sm font-medium text-slate-900">
                                {dish.name}
                              </span>
                              {dish.isVeg !== null && (
                                <span
                                  className={`shrink-0 text-[11px] font-medium ${
                                    dish.isVeg ? 'text-emerald-700' : 'text-amber-800'
                                  }`}
                                >
                                  {dish.isVeg ? 'Veg' : 'Non-veg'}
                                </span>
                              )}
                              {!dish.active && (
                                <span className="shrink-0 text-[11px] text-slate-400">
                                  (Hidden)
                                </span>
                              )}
                              {isTie && (
                                <span className="shrink-0 text-[11px] font-medium text-indigo-700">
                                  Tie
                                </span>
                              )}
                            </div>

                            <span className="shrink-0 font-mono text-xs tabular-nums text-slate-600">
                              <span className="font-semibold text-slate-900">
                                {dish.votes}
                              </span>{' '}
                              <span className="text-slate-400">({pct}%)</span>
                            </span>
                          </div>

                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                isLeader
                                  ? 'bg-indigo-600'
                                  : dish.votes > 0
                                    ? 'bg-slate-400'
                                    : 'bg-transparent'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
