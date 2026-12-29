import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  RefreshCw,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { getTodayIstDate } from '../../lib/mess';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

type MealType = 'breakfast' | 'lunch' | 'snacks' | 'dinner';

interface DishRow {
  id: string;
  name: string;
  meal_type: string;
  is_veg?: boolean | null;
  active?: boolean | null;
}

interface VotingPollRow {
  id: string;
  title?: string | null;
  closes_at?: string | null;
  is_open?: boolean | null;
}

interface OwnVoteRow {
  id?: string;
  poll_id?: string | null;
  dish_id?: string | null;
  dish_name?: string | null;
  meal_type?: string | null;
  vote_date?: string | null;
  created_at?: string | null;
}

interface DishOption {
  id: string;
  name: string;
  mealType: MealType;
  isVeg: boolean | null;
}

interface CastVote {
  dishId: string;
  dishName: string;
  createdAt: string | null;
}

const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'snacks', 'dinner'];

const MEAL_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  snacks: 'Snacks',
  dinner: 'Dinner',
};

function normalizeMealType(raw?: string | null): MealType {
  const lower = (raw ?? '').toLowerCase();
  if (MEAL_ORDER.includes(lower as MealType)) {
    return lower as MealType;
  }
  return 'lunch';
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
  const [submittedVotes, setSubmittedVotes] = useState<Partial<Record<MealType, CastVote>>>({});

  const [activeMeal, setActiveMeal] = useState<MealType>('breakfast');
  const [picks, setPicks] = useState<Partial<Record<MealType, string>>>({});

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadVotingData = useCallback(
    async (isManualRefresh = false) => {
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
        // Aligns with Postgres IST vote_date (migration 016); falls back to local IST date.
        let activeVoteDate = getTodayIstDate();
        const voteDateRes = await supabase.rpc('get_current_vote_date');
        if (
          !voteDateRes.error &&
          typeof voteDateRes.data === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(voteDateRes.data)
        ) {
          activeVoteDate = voteDateRes.data;
        }

        const [pollRes, dishesRes, ownVotesRes] = await Promise.all([
          supabase
            .from('voting_polls')
            .select('id, title, closes_at, is_open')
            .order('closes_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from('dishes')
            .select('id, name, meal_type, is_veg, active')
            .eq('active', true)
            .order('meal_type', { ascending: true })
            .order('name', { ascending: true }),
          user?.id
            ? supabase
                .from('dish_votes')
                .select('id, poll_id, dish_id, dish_name, meal_type, vote_date, created_at')
                .eq('student_id', user.id)
                .eq('vote_date', activeVoteDate)
            : Promise.resolve({ data: [] as OwnVoteRow[], error: null }),
        ]);

        if (!pollRes.error && pollRes.data) {
          setPoll(pollRes.data as VotingPollRow);
        } else {
          setPoll(null);
        }

        if (dishesRes.error) {
          throw new Error(dishesRes.error.message || 'Could not load dishes for voting.');
        }

        const dishRows = (dishesRes.data ?? []) as DishRow[];
        const mappedDishes: DishOption[] = dishRows
          .filter((d) => Boolean(d.id && d.name))
          .map((d) => ({
            id: String(d.id),
            name: d.name,
            mealType: normalizeMealType(d.meal_type),
            isVeg: typeof d.is_veg === 'boolean' ? d.is_veg : null,
          }));
        setDishes(mappedDishes);

        if (ownVotesRes.error) {
          setError(
            ownVotesRes.error.message ||
              'Could not check your existing votes. Make sure migration 011 has been run in Supabase.'
          );
          setSubmittedVotes({});
        } else {
          const nextSubmitted: Partial<Record<MealType, CastVote>> = {};
          for (const row of (ownVotesRes.data ?? []) as OwnVoteRow[]) {
            if (!row.meal_type) continue;
            const meal = normalizeMealType(row.meal_type);
            nextSubmitted[meal] = {
              dishId: row.dish_id ? String(row.dish_id) : '',
              dishName: row.dish_name?.trim() || 'Selected dish',
              createdAt: row.created_at ?? null,
            };
          }
          setSubmittedVotes(nextSubmitted);

          // Remove any pending draft selection for meals already voted today.
          setPicks((prev) => {
            const cleaned: Partial<Record<MealType, string>> = {};
            for (const meal of MEAL_ORDER) {
              if (!nextSubmitted[meal] && prev[meal]) {
                cleaned[meal] = prev[meal];
              }
            }
            return cleaned;
          });
        }
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : 'Unable to load voting data.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user?.id]
  );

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

  useEffect(() => {
    if (availableMeals.length > 0 && !availableMeals.includes(activeMeal)) {
      setActiveMeal(availableMeals[0]);
    }
  }, [availableMeals, activeMeal]);

  const pendingMeals = MEAL_ORDER.filter(
    (m) => !submittedVotes[m] && Boolean(picks[m])
  );
  const totalPending = pendingMeals.length;
  const totalSubmittedToday = availableMeals.filter((m) =>
    Boolean(submittedVotes[m])
  ).length;
  const allMealsVotedToday =
    availableMeals.length > 0 && totalSubmittedToday === availableMeals.length;

  function handleToggleDish(meal: MealType, dishId: string) {
    if (isClosed || submittedVotes[meal]) return;
    setNotice(null);
    setError(null);
    setPicks((prev) => ({
      ...prev,
      [meal]: prev[meal] === dishId ? undefined : dishId,
    }));
  }

  async function notifyStaffVoteChanged() {
    try {
      const channel = supabase.channel('mess-votes-live');
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 1500);
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            window.clearTimeout(timer);
            void channel
              .send({
                type: 'broadcast',
                event: 'vote_cast',
                payload: {},
              })
              .finally(() => {
                void supabase.removeChannel(channel);
                resolve();
              });
          } else if (
            status === 'CHANNEL_ERROR' ||
            status === 'TIMED_OUT' ||
            status === 'CLOSED'
          ) {
            window.clearTimeout(timer);
            void supabase.removeChannel(channel);
            resolve();
          }
        });
      });
    } catch {
      // Non-critical live refresh notification.
    }
  }

  async function handleSubmitVotes() {
    if (isClosed || totalPending === 0) return;

    if (!isSupabaseConfigured) {
      setError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    if (!user?.id) {
      setError('Please sign in with your student account to submit your vote.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);

    const rowsToInsert = pendingMeals.flatMap((meal) => {
      const pickedId = picks[meal];
      if (!pickedId) return [];
      const dish = groupedDishes[meal].find((d) => d.id === pickedId);
      if (!dish) return [];
      // Uses authenticated Supabase client (logged-in user's JWT).
      // Omit vote_date so Postgres sets DEFAULT current_date; never send student_email.
      return [
        {
          poll_id: poll?.id ?? null,
          dish_id: dish.id,
          dish_name: dish.name,
          meal_type: meal,
          student_id: user.id,
        },
      ];
    });

    if (rowsToInsert.length === 0) {
      setSubmitting(false);
      return;
    }

    try {
      const { error: insertError } = await supabase
        .from('dish_votes')
        .insert(rowsToInsert);

      if (insertError) {
        if (
          insertError.code === '23505' ||
          /duplicate key|unique constraint/i.test(insertError.message ?? '')
        ) {
          setError(
            'You already voted for one or more of these meals today. Your saved votes have been refreshed.'
          );
          await loadVotingData(true);
          return;
        }
        if (
          insertError.code === '42501' ||
          /row-level security/i.test(insertError.message ?? '')
        ) {
          setError(
            'Your vote could not be accepted. Make sure voting is still open and you are signed in as a student.'
          );
          return;
        }
        setError(
          insertError.message ||
            'Could not submit your votes right now. Please try again.'
        );
        return;
      }

      setPicks({});
      setNotice(
        `Your ${rowsToInsert.length === 1 ? 'vote has' : `${rowsToInsert.length} votes have`} been recorded for today.`
      );
      await loadVotingData(true);
      void notifyStaffVoteChanged();
    } catch {
      setError(
        'Network error while submitting your votes. Check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  const activeMealVote = submittedVotes[activeMeal];

  return (
    <div className="space-y-6">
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
            Pick one favorite dish per meal slot per day before voting closes.
            You can only see your own vote.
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
              {totalSubmittedToday} / {availableMeals.length || MEAL_ORDER.length} voted today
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
            Dishes appear here once mess staff add them in Dishes &amp; Voting.
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-12">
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
                const voted = Boolean(submittedVotes[meal]);
                const hasPick = !voted && Boolean(picks[meal]);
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
                    {voted ? (
                      <span className="ml-1.5 text-emerald-700">· Voted</span>
                    ) : hasPick ? (
                      <span className="ml-1.5 text-indigo-700">· Picked</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="mt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2">
                <h2 className="text-base font-semibold text-slate-900">
                  {MEAL_LABELS[activeMeal]} options
                </h2>
                {activeMealVote ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Voted today
                  </span>
                ) : (
                  <span className="text-xs text-slate-500">Select 1 dish</span>
                )}
              </div>

              <ul className="divide-y divide-slate-200">
                {groupedDishes[activeMeal].map((dish) => {
                  const isVotedDish = activeMealVote?.dishId === dish.id;
                  const selected = activeMealVote
                    ? isVotedDish
                    : picks[activeMeal] === dish.id;
                  const disabled = isClosed || Boolean(activeMealVote);

                  return (
                    <li key={dish.id}>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handleToggleDish(activeMeal, dish.id)}
                        className={`flex min-h-[56px] w-full items-center justify-between gap-4 rounded-lg px-3 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-600 disabled:cursor-not-allowed ${
                          isVotedDish
                            ? 'bg-emerald-50 text-emerald-950'
                            : selected
                              ? 'bg-indigo-50 text-indigo-950'
                              : disabled
                                ? 'opacity-55'
                                : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3.5">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                              isVotedDish
                                ? 'border-emerald-700 bg-emerald-700 text-white'
                                : selected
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

                        {isVotedDish && (
                          <span className="text-xs font-medium text-emerald-800 whitespace-nowrap shrink-0">
                            Your vote
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>

          <aside className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4">
            <h2 className="text-base font-semibold text-slate-900">
              Your Ballot
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              One vote per meal slot each day. Once submitted, it is locked.
            </p>

            <ul className="mt-4 divide-y divide-slate-200 text-sm">
              {MEAL_ORDER.map((meal) => {
                if (groupedDishes[meal].length === 0) return null;
                const voted = submittedVotes[meal];
                const pickedId = picks[meal];
                const pickedDish = pickedId
                  ? groupedDishes[meal].find((d) => d.id === pickedId)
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
                        voted
                          ? 'font-medium text-emerald-800'
                          : pickedDish
                            ? 'font-medium text-slate-900'
                            : 'text-slate-400'
                      }`}
                    >
                      {voted ? `${voted.dishName} (Voted)` : pickedDish ? pickedDish.name : 'Not selected'}
                    </span>
                  </li>
                );
              })}
            </ul>

            <button
              type="button"
              disabled={isClosed || totalPending === 0 || submitting}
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
              ) : allMealsVotedToday ? (
                <span>All votes submitted today</span>
              ) : (
                <span>
                  Submit {totalPending} {totalPending === 1 ? 'vote' : 'votes'}
                </span>
              )}
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
