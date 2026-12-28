import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  Clock,
  Loader2,
  Lock,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  formatIstDateTime,
  getTodayIstIsoDate,
  inferMessTypeFromHostel,
  type RsvpStatus,
} from '../lib/demand';
import {
  MEAL_LABELS,
  MEAL_ORDER,
  MEAL_TIMES,
  isMissingTableError,
  normalizeMealType,
  type MealType,
} from '../lib/mess';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface PublishedMenuRow {
  menu_date?: string | null;
  day_of_week?: string | null;
  meal_type: string;
  dish_name: string;
}

interface MealResponseRow {
  id: string;
  meal_date: string;
  meal_type: MealType;
  status: RsvpStatus;
  updated_at: string;
}

interface CutoffInfo {
  isOpen: boolean;
  cutoffAt: string | null;
}

function addDaysToIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function getWeekdayNameFromIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(y, m - 1, d)))
    .toLowerCase();
}

export function StudentMealRsvp() {
  const { user } = useAuth();
  const todayIst = useMemo(() => getTodayIstIsoDate(), []);
  const tomorrowIst = useMemo(() => addDaysToIso(todayIst, 1), [todayIst]);
  const [selectedDate, setSelectedDate] = useState(todayIst);

  const messType = useMemo(
    () => inferMessTypeFromHostel(user?.hostel ?? user?.hostelBlock),
    [user?.hostel, user?.hostelBlock]
  );

  const [menuByMeal, setMenuByMeal] = useState<Record<MealType, string[]>>({
    breakfast: [],
    lunch: [],
    snacks: [],
    dinner: [],
  });
  const [responses, setResponses] = useState<Partial<Record<MealType, RsvpStatus>>>({});
  const [cutoffs, setCutoffs] = useState<Partial<Record<MealType, CutoffInfo>>>({});
  const [loading, setLoading] = useState(true);
  const [savingMeal, setSavingMeal] = useState<MealType | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSlotData = useCallback(async () => {
    if (!isSupabaseConfigured || !user?.id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const weekday = getWeekdayNameFromIso(selectedDate);

      const [menuRes, respRes, ...cutoffResults] = await Promise.all([
        supabase
          .from('mess_menu')
          .select('menu_date, day_of_week, meal_type, dish_name')
          .order('meal_type', { ascending: true }),
        supabase
          .from('meal_responses')
          .select('id, meal_date, meal_type, status, updated_at')
          .eq('student_id', user.id)
          .eq('meal_date', selectedDate),
        ...MEAL_ORDER.map((meal) =>
          supabase.rpc('is_meal_rsvp_open', {
            p_meal_date: selectedDate,
            p_meal_type: meal,
            p_mess_type: messType,
          })
        ),
      ]);

      if (isMissingTableError(respRes.error)) {
        setTableMissing(true);
        setLoading(false);
        return;
      }

      setTableMissing(false);

      if (respRes.error) {
        setError('Could not load your meal responses right now.');
      } else {
        const map: Partial<Record<MealType, RsvpStatus>> = {};
        for (const row of (respRes.data ?? []) as MealResponseRow[]) {
          map[normalizeMealType(row.meal_type)] = row.status;
        }
        setResponses(map);
      }

      // Group published menu rows for the selected date (or weekday fallback).
      const grouped: Record<MealType, string[]> = {
        breakfast: [],
        lunch: [],
        snacks: [],
        dinner: [],
      };
      if (!menuRes.error && Array.isArray(menuRes.data)) {
        const allRows = menuRes.data as PublishedMenuRow[];
        const dated = allRows.filter(
          (r) => r.menu_date && r.menu_date.slice(0, 10) === selectedDate
        );
        const chosen =
          dated.length > 0
            ? dated
            : allRows.filter(
                (r) =>
                  !r.menu_date &&
                  r.day_of_week?.trim().toLowerCase() === weekday
              );

        for (const row of chosen) {
          const name = row.dish_name?.trim();
          if (!name) continue;
          const meal = normalizeMealType(row.meal_type);
          if (!grouped[meal].includes(name)) {
            grouped[meal].push(name);
          }
        }
      }
      setMenuByMeal(grouped);

      const cutoffMap: Partial<Record<MealType, CutoffInfo>> = {};
      MEAL_ORDER.forEach((meal, idx) => {
        const rpcRes = cutoffResults[idx];
        if (!rpcRes?.error && rpcRes?.data && typeof rpcRes.data === 'object') {
          const payload = rpcRes.data as { is_open?: boolean; cutoff_at?: string | null };
          cutoffMap[meal] = {
            isOpen: Boolean(payload.is_open),
            cutoffAt: payload.cutoff_at ?? null,
          };
        }
      });
      setCutoffs(cutoffMap);
    } catch {
      setError('Could not load meal attendance options right now.');
    } finally {
      setLoading(false);
    }
  }, [messType, selectedDate, user?.id]);

  useEffect(() => {
    void loadSlotData();
  }, [loadSlotData]);

  async function handleRespond(meal: MealType, nextStatus: RsvpStatus) {
    if (!user?.id || !isSupabaseConfigured) return;

    const cutoff = cutoffs[meal];
    if (cutoff && !cutoff.isOpen) {
      setError(`The cutoff for ${MEAL_LABELS[meal]} has passed (Asia/Kolkata).`);
      return;
    }

    setSavingMeal(meal);
    setError(null);
    setNotice(null);

    try {
      const { error: upsertError } = await supabase
        .from('meal_responses')
        .upsert(
          {
            student_id: user.id,
            meal_date: selectedDate,
            meal_type: meal,
            mess_type: messType,
            status: nextStatus,
          },
          { onConflict: 'student_id,meal_date,meal_type' }
        );

      if (upsertError) {
        if (/cutoff/i.test(upsertError.message)) {
          setError(`The cutoff for ${MEAL_LABELS[meal]} has passed (Asia/Kolkata).`);
          void loadSlotData();
        } else {
          setError(upsertError.message || 'Could not save your response.');
        }
        return;
      }

      setResponses((prev) => ({ ...prev, [meal]: nextStatus }));
      setNotice(
        `Saved: ${MEAL_LABELS[meal]} marked as "${
          nextStatus === 'eating' ? 'Eating' : 'Not eating'
        }".`
      );
    } catch {
      setError('Could not save your response. Please try again.');
    } finally {
      setSavingMeal(null);
    }
  }

  if (!user) return null;

  return (
    <section
      aria-labelledby="meal-rsvp-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="meal-rsvp-heading" className="text-lg font-semibold text-slate-900">
            Meal Attendance
          </h2>
          <p className="mt-0.5 text-sm text-slate-600">
            Mark whether you&apos;re eating before each meal&apos;s cutoff (IST / Asia/Kolkata) so the mess cooks the right amount.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedDate(todayIst);
                setNotice(null);
              }}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedDate === todayIst
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedDate(tomorrowIst);
                setNotice(null);
              }}
              className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedDate === tomorrowIst
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Tomorrow
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span className="sr-only">Choose meal date</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedDate(e.target.value);
                  setNotice(null);
                }
              }}
              className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </label>
        </div>
      </div>

      {tableMissing ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            Meal attendance is not enabled yet. Run{' '}
            <span className="font-mono">013_mess_demand_prediction.sql</span> in Supabase SQL Editor.
          </p>
        </div>
      ) : (
        <>
          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
            >
              <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
              {MEAL_ORDER.map((m) => (
                <div key={m} className="h-36 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : (
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {MEAL_ORDER.map((meal) => {
                const dishes = menuByMeal[meal];
                const current = responses[meal];
                const cutoff = cutoffs[meal];
                const isOpen = cutoff ? cutoff.isOpen : true;
                const isSaving = savingMeal === meal;

                return (
                  <article
                    key={meal}
                    className={`flex flex-col justify-between rounded-xl border p-4 transition-colors ${
                      current === 'eating'
                        ? 'border-emerald-200 bg-emerald-50/30'
                        : current === 'not_eating'
                          ? 'border-slate-300 bg-slate-50/80'
                          : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            {MEAL_LABELS[meal]}
                          </h3>
                          <p className="font-mono text-[11px] tabular-nums text-slate-500">
                            {MEAL_TIMES[meal]}
                          </p>
                        </div>
                        {!isOpen ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 whitespace-nowrap">
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            Closed
                          </span>
                        ) : current === 'eating' ? (
                          <span className="rounded-md border border-emerald-200 bg-emerald-100/80 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 whitespace-nowrap">
                            Eating
                          </span>
                        ) : current === 'not_eating' ? (
                          <span className="rounded-md border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 whitespace-nowrap">
                            Skipping
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-2.5 min-h-[38px]">
                        {dishes.length > 0 ? (
                          <p className="line-clamp-2 text-xs leading-relaxed text-slate-600">
                            {dishes.join(', ')}
                          </p>
                        ) : (
                          <p className="inline-flex items-center gap-1 text-xs text-slate-400">
                            <UtensilsCrossed className="h-3 w-3" aria-hidden="true" />
                            Menu not published yet
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 space-y-2.5 border-t border-slate-200/70 pt-3">
                      <p className="flex items-center gap-1 text-[11px] text-slate-500">
                        <Clock className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
                        <span className="truncate">
                          {cutoff?.cutoffAt
                            ? `Cutoff: ${formatIstDateTime(cutoff.cutoffAt)}`
                            : 'Asia/Kolkata cutoff'}
                        </span>
                      </p>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={!isOpen || isSaving}
                          onClick={() => void handleRespond(meal, 'eating')}
                          className={`inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                            current === 'eating'
                              ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-900'
                          }`}
                        >
                          {isSaving && current !== 'eating' ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Eating</span>
                        </button>

                        <button
                          type="button"
                          disabled={!isOpen || isSaving}
                          onClick={() => void handleRespond(meal, 'not_eating')}
                          className={`inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                            current === 'not_eating'
                              ? 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          {isSaving && current !== 'not_eating' ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Not eating</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
