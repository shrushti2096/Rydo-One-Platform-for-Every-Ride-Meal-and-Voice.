import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { isSupabaseConfigured, supabase, supabaseConfig } from '../../lib/supabase';

type MealType = 'breakfast' | 'lunch' | 'snacks' | 'dinner';

interface DishRow {
  id?: string | number;
  name: string;
  meal_type: string;
  is_veg?: boolean | null;
  active?: boolean | null;
}

interface VotingPollRow {
  id: string | number;
  title?: string | null;
  closes_at?: string | null;
  is_open?: boolean | null;
}

interface DishVoteRow {
  dish_id?: string | number | null;
  dish_name?: string | null;
  meal_type?: string | null;
}

interface DishOption {
  key: string;
  id: string | number | null;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
}

interface StoredVotes {
  pollId: string | null;
  picks: Partial<Record<MealType, string>>;
  submittedAt: string;
  syncedToServer: boolean;
}

const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'snacks', 'dinner'];

const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  snacks: 'Snacks',
  dinner: 'Dinner',
};

const STORAGE_KEY = 'smart-hostel-dish-votes';

function normalizeMealType(raw: string): MealType {
  const lower = raw.toLowerCase();
  if (MEAL_ORDER.includes(lower as MealType)) {
    return lower as MealType;
  }
  return 'lunch';
}

function readStoredVotes(): StoredVotes | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredVotes;
    if (parsed && typeof parsed === 'object' && parsed.picks) {
      return parsed;
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

function saveStoredVotes(votes: StoredVotes) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(votes));
  } catch {
    // Ignore storage write errors.
  }
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return 'Closed';
  const totalSeconds = Math.floor(msRemaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    return `${days}d ${pad(hours)}h ${pad(minutes)}m left`;
  }
  return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s left`;
}

export default function Voting() {
  const { user } = useAuth();

  const [poll, setPoll] = useState<VotingPollRow | null>(null);
  const [dishes, setDishes] = useState<DishOption[]>([]);
  const [voteCounts, setVoteCounts] = useState<Record<string, number>>({});
  const [hasServerVoteCounts, setHasServerVoteCounts] = useState(false);

  const [activeMeal, setActiveMeal] = useState<MealType>('breakfast');
  const [picks, setPicks] = useState<Partial<Record<MealType, string>>>(
    () => readStoredVotes()?.picks ?? {}
  );
  const [lastSubmitted, setLastSubmitted] = useState<StoredVotes | null>(
    readStoredVotes
  );

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadVotingData = useCallback(async (isManualRefresh = false) => {
    const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
    const anonKey = supabaseConfig.anonKey;

    if (!baseUrl || !anonKey) {
      setError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    };

    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const [pollRes, dishesRes, votesRes] = await Promise.all([
        fetch(
          `${baseUrl}/rest/v1/voting_polls?select=id,title,closes_at,is_open&order=closes_at.desc&limit=1`,
          { headers }
        ),
        fetch(
          `${baseUrl}/rest/v1/dishes?select=id,name,meal_type,is_veg,active&active=eq.true&order=meal_type.asc,name.asc`,
          { headers }
        ),
        fetch(
          `${baseUrl}/rest/v1/dish_votes?select=dish_id,dish_name,meal_type`,
          { headers }
        ),
      ]);

      if (pollRes.ok) {
        const pollRows = (await pollRes.json()) as VotingPollRow[];
        setPoll(Array.isArray(pollRows) && pollRows[0] ? pollRows[0] : null);
      } else {
        setPoll(null);
      }

      if (dishesRes.status === 404) {
        setDishes([]);
      } else if (!dishesRes.ok) {
        throw new Error('Could not load dishes for voting.');
      } else {
        const dishRows = (await dishesRes.json()) as DishRow[];
        const mapped: DishOption[] = Array.isArray(dishRows)
          ? dishRows.map((d) => ({
              key: d.id !== undefined ? String(d.id) : d.name,
              id: d.id ?? null,
              name: d.name,
              mealType: normalizeMealType(d.meal_type),
              isVeg: typeof d.is_veg === 'boolean' ? d.is_veg : null,
            }))
          : [];
        setDishes(mapped);
      }

      if (votesRes.ok) {
        const voteRows = (await votesRes.json()) as DishVoteRow[];
        if (Array.isArray(voteRows)) {
          const counts: Record<string, number> = {};
          for (const row of voteRows) {
            const key =
              row.dish_id !== null && row.dish_id !== undefined
                ? String(row.dish_id)
                : row.dish_name ?? '';
            if (!key) continue;
            counts[key] = (counts[key] ?? 0) + 1;
          }
          setVoteCounts(counts);
          setHasServerVoteCounts(true);
        }
      } else {
        setVoteCounts({});
        setHasServerVoteCounts(false);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Unable to load voting data.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadVotingData(false);
  }, [loadVotingData]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('student-voting-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'voting_polls' },
        () => {
          void loadVotingData(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dishes' },
        () => {
          void loadVotingData(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dish_votes' },
        () => {
          void loadVotingData(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadVotingData]);

  const deadlineMs = useMemo(() => {
    if (!poll?.closes_at) return null;
    const parsed = new Date(poll.closes_at).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }, [poll?.closes_at]);

  // Tick every second only when an active deadline exists.
  useEffect(() => {
    if (deadlineMs === null) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadlineMs]);

  const msRemaining = deadlineMs !== null ? deadlineMs - nowMs : null;
  const isClosed =
    poll?.is_open === false || (msRemaining !== null && msRemaining <= 0);

  const groupedDishes = useMemo(() => {
    const groups: Record<MealType, DishOption[]> = {
      breakfast: [],
      lunch: [],
      snacks: [],
      dinner: [],
    };
    for (const dish of dishes) {
      groups[dish.mealType].push(dish);
    }
    return groups;
  }, [dishes]);

  const availableMeals = MEAL_ORDER.filter(
    (meal) => groupedDishes[meal].length > 0
  );

  // Switch active tab if the current slot has no dishes after load.
  useEffect(() => {
    if (
      availableMeals.length > 0 &&
      !availableMeals.includes(activeMeal)
    ) {
      setActiveMeal(availableMeals[0]);
    }
  }, [availableMeals, activeMeal]);

  const totalPicked = MEAL_ORDER.filter((m) => Boolean(picks[m])).length;

  function handleToggleDish(meal: MealType, dishKey: string) {
    if (isClosed) return;
    setNotice(null);
    setPicks((prev) => ({
      ...prev,
      [meal]: prev[meal] === dishKey ? undefined : dishKey,
    }));
  }

  async function handleSubmitVotes() {
    if (isClosed || totalPicked === 0) return;

    setSubmitting(true);
    setError(null);
    setNotice(null);

    const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
    const anonKey = supabaseConfig.anonKey;
    const pollId = poll ? String(poll.id) : null;
    let syncedToServer = false;

    const rowsToInsert = MEAL_ORDER.flatMap((meal) => {
      const pickedKey = picks[meal];
      if (!pickedKey) return [];
      const dish = groupedDishes[meal].find((d) => d.key === pickedKey);
      if (!dish) return [];
      return [
        {
          poll_id: poll?.id ?? null,
          dish_id: dish.id,
          dish_name: dish.name,
          meal_type: meal,
          student_id: user?.id ?? null,
          student_email: user?.email ?? null,
        },
      ];
    });

    if (baseUrl && anonKey && rowsToInsert.length > 0) {
      try {
        const response = await fetch(`${baseUrl}/rest/v1/dish_votes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
            Prefer: 'return=minimal',
          },
          body: JSON.stringify(rowsToInsert),
        });
        if (response.ok) {
          syncedToServer = true;
        }
      } catch {
        syncedToServer = false;
      }
    }

    const saved: StoredVotes = {
      pollId,
      picks,
      submittedAt: new Date().toISOString(),
      syncedToServer,
    };
    setLastSubmitted(saved);
    saveStoredVotes(saved);
    setNotice(
      syncedToServer
        ? 'Your votes have been recorded for this menu round.'
        : 'Votes saved on this device. Add the dish_votes table in Supabase to count them across all students.'
    );

    if (syncedToServer) {
      void loadVotingData(true);
    }

    setSubmitting(false);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Student Portal
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            {poll?.title ?? 'Mess Voting'}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Dish Voting
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Pick one favorite dish per meal slot before voting closes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadVotingData(true)}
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

      {/* Deadline Bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3.5 text-sm ${
          isClosed
            ? 'border-rose-200 bg-rose-50 text-rose-900'
            : 'border-slate-200 bg-white text-slate-800'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <Clock
            className={`h-4 w-4 shrink-0 ${
              isClosed ? 'text-rose-600' : 'text-indigo-700'
            }`}
            aria-hidden="true"
          />
          <span className="font-medium">
            {isClosed
              ? 'Voting is closed'
              : deadlineMs !== null
                ? 'Voting closes soon'
                : 'No deadline configured yet'}
          </span>
          {poll?.closes_at && (
            <>
              <span className="text-slate-400" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-600">
                {new Date(poll.closes_at).toLocaleString()}
              </span>
            </>
          )}
        </div>

        <div className="font-mono text-xs font-semibold tabular-nums">
          {msRemaining !== null ? (
            <span className={isClosed ? 'text-rose-700' : 'text-indigo-700'}>
              {formatCountdown(msRemaining)}
            </span>
          ) : (
            <span className="text-slate-500">
              {totalPicked} / {availableMeals.length || MEAL_ORDER.length} picked
            </span>
          )}
        </div>
      </div>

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

      {notice && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
            aria-hidden="true"
          />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-14 animate-pulse rounded-xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : dishes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <UtensilsCrossed
            className="mx-auto h-7 w-7 text-slate-400"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No dishes available to vote on
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Dishes appear here once mess staff add them or after running{' '}
            <span className="font-mono text-xs">supabase/seed.sql</span>.
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Dish Selection List */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8">
            <div
              role="tablist"
              aria-label="Choose meal category"
              className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
            >
              {MEAL_ORDER.map((meal) => {
                const count = groupedDishes[meal].length;
                if (count === 0) return null;
                const active = activeMeal === meal;
                const hasPick = Boolean(picks[meal]);
                return (
                  <button
                    key={meal}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveMeal(meal)}
                    className={`min-h-[38px] flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>{MEAL_LABELS[meal]}</span>
                    {hasPick && (
                      <span
                        className="ml-1.5 text-emerald-700"
                        aria-label="selected"
                      >
                        · Selected
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-5">
              <div className="flex items-baseline justify-between gap-2 pb-2">
                <h2 className="text-base font-semibold text-slate-900">
                  {MEAL_LABELS[activeMeal]} options
                </h2>
                <span className="text-xs text-slate-500">
                  Select 1 dish
                </span>
              </div>

              <ul className="divide-y divide-slate-200">
                {groupedDishes[activeMeal].map((dish) => {
                  const selected = picks[activeMeal] === dish.key;
                  const votesForDish = voteCounts[dish.key] ?? 0;

                  return (
                    <li key={dish.key}>
                      <button
                        type="button"
                        disabled={isClosed}
                        onClick={() => handleToggleDish(activeMeal, dish.key)}
                        className={`flex min-h-[56px] w-full items-center justify-between gap-4 rounded-lg px-3 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-65 ${
                          selected
                            ? 'bg-indigo-50 text-indigo-950'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3.5">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                              selected
                                ? 'border-indigo-700 bg-indigo-700 text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {selected && (
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-900">
                              {dish.name}
                            </p>
                            {dish.isVeg !== null && (
                              <p
                                className={`mt-0.5 text-xs ${
                                  dish.isVeg
                                    ? 'text-emerald-700'
                                    : 'text-amber-800'
                                }`}
                              >
                                {dish.isVeg ? 'Veg' : 'Non-veg'}
                              </p>
                            )}
                          </div>
                        </div>

                        {hasServerVoteCounts && (
                          <span className="font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                            {votesForDish}{' '}
                            {votesForDish === 1 ? 'vote' : 'votes'}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>

          {/* Vote Summary & Submit */}
          <aside className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4">
            <h2 className="text-base font-semibold text-slate-900">
              Your Ballot
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Review your picks before submitting.
            </p>

            <ul className="mt-4 divide-y divide-slate-200 text-sm">
              {MEAL_ORDER.map((meal) => {
                if (groupedDishes[meal].length === 0) return null;
                const pickedKey = picks[meal];
                const pickedDish = pickedKey
                  ? groupedDishes[meal].find((d) => d.key === pickedKey)
                  : undefined;

                return (
                  <li
                    key={meal}
                    className="flex items-start justify-between gap-3 py-3 first:pt-0"
                  >
                    <span className="text-xs font-medium text-slate-500">
                      {MEAL_LABELS[meal]}
                    </span>
                    <span
                      className={`text-right text-sm ${
                        pickedDish
                          ? 'font-medium text-slate-900'
                          : 'text-slate-400'
                      }`}
                    >
                      {pickedDish ? pickedDish.name : 'Not selected'}
                    </span>
                  </li>
                );
              })}
            </ul>

            <button
              type="button"
              disabled={isClosed || totalPicked === 0 || submitting}
              onClick={() => void handleSubmitVotes()}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 whitespace-nowrap shrink-0"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Submitting...</span>
                </>
              ) : isClosed ? (
                <span>Voting closed</span>
              ) : (
                <span>
                  Submit {totalPicked} {totalPicked === 1 ? 'vote' : 'votes'}
                </span>
              )}
            </button>

            {lastSubmitted && (
              <p className="mt-3 text-center font-mono text-[11px] tabular-nums text-slate-500">
                Last saved{' '}
                {new Date(lastSubmitted.submittedAt).toLocaleTimeString()}
              </p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
