import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  MEAL_LABELS,
  MEAL_ORDER,
  MESS_SQL_SETUP,
  formatCountdown,
  isMissingTableError,
  normalizeMealType,
  toDatetimeLocalValue,
  type MealType,
} from '../../lib/mess';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface DishesProps {
  onBackToHome?: () => void;
  onOpenProfile?: () => void;
}

interface DishRecord {
  id: string;
  name: string;
  mealType: MealType;
  isVeg: boolean;
  active: boolean;
}

interface VotingPollRecord {
  id: string;
  title: string;
  closesAt: string | null;
  isOpen: boolean;
}

interface RawDishRow {
  id?: string | number;
  name?: string | null;
  meal_type?: string | null;
  is_veg?: boolean | null;
  active?: boolean | null;
}

interface RawVoteRow {
  dish_id?: string | number | null;
  dish_name?: string | null;
}

export default function Dishes({ onBackToHome }: DishesProps) {
  const [dishes, setDishes] = useState<DishRecord[]>([]);
  const [voteCounts, setVoteCounts] = useState<Record<string, number>>({});
  const [poll, setPoll] = useState<VotingPollRecord | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [missingTables, setMissingTables] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Voting deadline form state
  const [pollTitle, setPollTitle] = useState('Weekly Menu Vote');
  const [deadlineInput, setDeadlineInput] = useState('');
  const [pollIsOpen, setPollIsOpen] = useState(true);
  const [savingPoll, setSavingPoll] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Add dish form state
  const [newName, setNewName] = useState('');
  const [newMeal, setNewMeal] = useState<MealType>('breakfast');
  const [newIsVeg, setNewIsVeg] = useState(true);
  const [addingDish, setAddingDish] = useState(false);

  // Inline edit / delete state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editMeal, setEditMeal] = useState<MealType>('lunch');
  const [editIsVeg, setEditIsVeg] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Filters
  const [mealFilter, setMealFilter] = useState<'all' | MealType>('all');
  const [dietFilter, setDietFilter] = useState<'all' | 'veg' | 'non-veg'>('all');
  const [searchQuery, setSearchQuery] = useState('');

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
      const [dishesRes, pollRes, votesRes] = await Promise.all([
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
        supabase.from('dish_votes').select('dish_id, dish_name'),
      ]);

      const noDishesTable = isMissingTableError(dishesRes.error);
      const noPollTable = isMissingTableError(pollRes.error);

      if (noDishesTable && noPollTable) {
        setMissingTables(true);
        setDishes([]);
        setPoll(null);
        setVoteCounts({});
        return;
      }

      setMissingTables(noDishesTable || noPollTable);

      if (!dishesRes.error && Array.isArray(dishesRes.data)) {
        setDishes(
          (dishesRes.data as RawDishRow[])
            .filter((row) => Boolean(row.name?.trim()))
            .map((row, idx) => ({
              id: String(row.id ?? `dish-${idx}`),
              name: row.name!.trim(),
              mealType: normalizeMealType(row.meal_type),
              isVeg: row.is_veg !== false,
              active: row.active !== false,
            }))
        );
      }

      if (!pollRes.error && pollRes.data) {
        const p = pollRes.data as {
          id: string | number;
          title?: string | null;
          closes_at?: string | null;
          is_open?: boolean | null;
        };
        const record: VotingPollRecord = {
          id: String(p.id),
          title: p.title?.trim() || 'Weekly Menu Vote',
          closesAt: p.closes_at ?? null,
          isOpen: p.is_open !== false,
        };
        setPoll(record);
        setPollTitle(record.title);
        setDeadlineInput(toDatetimeLocalValue(record.closesAt));
        setPollIsOpen(record.isOpen);
      } else if (!isManualRefresh) {
        setPoll(null);
      }

      if (!votesRes.error && Array.isArray(votesRes.data)) {
        const map: Record<string, number> = {};
        for (const row of votesRes.data as RawVoteRow[]) {
          const key =
            row.dish_id !== null && row.dish_id !== undefined
              ? String(row.dish_id)
              : row.dish_name?.trim().toLowerCase() ?? '';
          if (!key) continue;
          map[key] = (map[key] ?? 0) + 1;
        }
        setVoteCounts(map);
      }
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

  // Real-time updates for dishes, poll deadline, and student votes.
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('mess-dishes-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dishes' },
        () => void loadData(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'voting_polls' },
        () => void loadData(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dish_votes' },
        () => void loadData(true)
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadData]);

  const savedDeadlineMs = useMemo(() => {
    if (!poll?.closesAt) return null;
    const ms = new Date(poll.closesAt).getTime();
    return Number.isNaN(ms) ? null : ms;
  }, [poll?.closesAt]);

  useEffect(() => {
    if (savedDeadlineMs === null) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [savedDeadlineMs]);

  const msRemaining = savedDeadlineMs !== null ? savedDeadlineMs - nowMs : null;
  const isPollClosed =
    poll?.isOpen === false || (msRemaining !== null && msRemaining <= 0);

  function applyPresetHours(hours: number) {
    const target = new Date(Date.now() + hours * 60 * 60 * 1000);
    setDeadlineInput(toDatetimeLocalValue(target.toISOString()));
    setPollIsOpen(true);
    setNotice(null);
  }

  async function handleSavePoll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedTitle = pollTitle.trim() || 'Weekly Menu Vote';
    let closesAtIso: string | null = null;
    if (deadlineInput.trim()) {
      const parsed = new Date(deadlineInput);
      if (Number.isNaN(parsed.getTime())) {
        setError('Please pick a valid voting deadline date and time.');
        return;
      }
      closesAtIso = parsed.toISOString();
    }

    setSavingPoll(true);
    try {
      const nowIso = new Date().toISOString();
      if (poll?.id) {
        const { error: updateErr } = await supabase
          .from('voting_polls')
          .update({
            title: trimmedTitle,
            closes_at: closesAtIso,
            is_open: pollIsOpen,
            updated_at: nowIso,
          })
          .eq('id', poll.id);

        if (updateErr) {
          throw new Error(updateErr.message || 'Could not update voting deadline.');
        }

        setPoll({
          id: poll.id,
          title: trimmedTitle,
          closesAt: closesAtIso,
          isOpen: pollIsOpen,
        });
      } else {
        const { data, error: insertErr } = await supabase
          .from('voting_polls')
          .insert({
            title: trimmedTitle,
            closes_at: closesAtIso,
            is_open: pollIsOpen,
            updated_at: nowIso,
          })
          .select('id, title, closes_at, is_open')
          .single();

        if (insertErr) {
          throw new Error(insertErr.message || 'Could not create voting poll.');
        }

        setPoll({
          id: String(data.id),
          title: data.title ?? trimmedTitle,
          closesAt: data.closes_at ?? closesAtIso,
          isOpen: data.is_open !== false,
        });
      }

      setNotice(
        pollIsOpen
          ? closesAtIso
            ? `Voting deadline saved for ${new Date(closesAtIso).toLocaleString()}.`
            : 'Voting opened with no deadline.'
          : 'Voting is now closed for students.'
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not save voting settings.'
      );
    } finally {
      setSavingPoll(false);
    }
  }

  async function handleAddDish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const trimmed = newName.trim();
    if (!trimmed) {
      setError('Please enter a dish name.');
      return;
    }

    setAddingDish(true);
    try {
      const { data, error: insertErr } = await supabase
        .from('dishes')
        .insert({
          name: trimmed,
          meal_type: newMeal,
          is_veg: newIsVeg,
          active: true,
        })
        .select('id, name, meal_type, is_veg, active')
        .single();

      if (insertErr) {
        if (insertErr.code === '23505') {
          setError(`"${trimmed}" is already in the dish list.`);
        } else {
          setError(insertErr.message || 'Could not add dish.');
        }
        return;
      }

      const added: DishRecord = {
        id: String(data.id),
        name: data.name,
        mealType: normalizeMealType(data.meal_type),
        isVeg: data.is_veg !== false,
        active: data.active !== false,
      };
      setDishes((prev) =>
        [...prev, added].sort(
          (a, b) =>
            MEAL_ORDER.indexOf(a.mealType) - MEAL_ORDER.indexOf(b.mealType) ||
            a.name.localeCompare(b.name)
        )
      );
      setNewName('');
      setNotice(`Added "${added.name}" to ${MEAL_LABELS[added.mealType]} options.`);
    } catch {
      setError('Unable to reach Supabase right now.');
    } finally {
      setAddingDish(false);
    }
  }

  async function handleToggleActive(dish: DishRecord) {
    setBusyId(dish.id);
    setError(null);
    setNotice(null);

    const nextActive = !dish.active;
    try {
      const { error: updateErr } = await supabase
        .from('dishes')
        .update({ active: nextActive })
        .eq('id', dish.id);

      if (updateErr) {
        throw new Error(updateErr.message || 'Could not update dish status.');
      }

      setDishes((prev) =>
        prev.map((d) => (d.id === dish.id ? { ...d, active: nextActive } : d))
      );
      setNotice(
        nextActive
          ? `"${dish.name}" is now visible for student voting.`
          : `"${dish.name}" is hidden from student voting.`
      );
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not update dish status.'
      );
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(dish: DishRecord) {
    setEditingId(dish.id);
    setEditName(dish.name);
    setEditMeal(dish.mealType);
    setEditIsVeg(dish.isVeg);
    setConfirmDeleteId(null);
  }

  async function handleSaveEdit(dish: DishRecord) {
    const trimmed = editName.trim();
    if (!trimmed) {
      setError('Dish name cannot be empty.');
      return;
    }

    setBusyId(dish.id);
    setError(null);
    setNotice(null);

    try {
      const { error: updateErr } = await supabase
        .from('dishes')
        .update({
          name: trimmed,
          meal_type: editMeal,
          is_veg: editIsVeg,
        })
        .eq('id', dish.id);

      if (updateErr) {
        if (updateErr.code === '23505') {
          setError(`Another dish named "${trimmed}" already exists.`);
        } else {
          setError(updateErr.message || 'Could not save dish changes.');
        }
        return;
      }

      setDishes((prev) =>
        prev.map((d) =>
          d.id === dish.id
            ? { ...d, name: trimmed, mealType: editMeal, isVeg: editIsVeg }
            : d
        )
      );
      setEditingId(null);
      setNotice(`Saved changes to "${trimmed}".`);
    } catch {
      setError('Unable to reach Supabase right now.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteDish(dish: DishRecord) {
    setBusyId(dish.id);
    setError(null);
    setNotice(null);

    try {
      const { error: delErr } = await supabase
        .from('dishes')
        .delete()
        .eq('id', dish.id);

      if (delErr) {
        throw new Error(delErr.message || 'Could not delete dish.');
      }

      setDishes((prev) => prev.filter((d) => d.id !== dish.id));
      setConfirmDeleteId(null);
      setNotice(`Removed "${dish.name}" from dish options.`);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not delete dish.'
      );
    } finally {
      setBusyId(null);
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

  const mealCounts = useMemo(() => {
    const counts: Record<'all' | MealType, number> = {
      all: dishes.length,
      breakfast: 0,
      lunch: 0,
      snacks: 0,
      dinner: 0,
    };
    for (const d of dishes) counts[d.mealType] += 1;
    return counts;
  }, [dishes]);

  const filteredDishes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dishes.filter((d) => {
      if (mealFilter !== 'all' && d.mealType !== mealFilter) return false;
      if (dietFilter === 'veg' && !d.isVeg) return false;
      if (dietFilter === 'non-veg' && d.isVeg) return false;
      if (q && !d.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [dishes, mealFilter, dietFilter, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {onBackToHome && (
            <button
              type="button"
              onClick={onBackToHome}
              className="mb-2 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-indigo-700 hover:text-indigo-800 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Mess Home</span>
            </button>
          )}
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Manage Dishes &amp; Voting Deadline
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Add or edit dish options for student voting and control when the
            current voting round closes in real time.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData(true)}
          disabled={loading || refreshing}
          className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      {notice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <span className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="cursor-pointer text-emerald-700 hover:text-emerald-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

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
              Mess tables are not created in Supabase yet
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run <span className="font-mono">006_mess.sql</span> in the
              Supabase SQL Editor to create <span className="font-mono">dishes</span> and{' '}
              <span className="font-mono">voting_polls</span>.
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

      {/* Top Row: Voting Deadline + Add Dish Form */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Voting Deadline Card */}
        <form
          onSubmit={handleSavePoll}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Voting Deadline
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Updates live on every student&apos;s Dish Voting screen.
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-xs font-medium tabular-nums ${
                isPollClosed
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              <Clock className="h-3 w-3" aria-hidden="true" />
              {isPollClosed
                ? 'Closed'
                : msRemaining !== null
                  ? formatCountdown(msRemaining)
                  : 'Open'}
            </span>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="poll-title"
              className="block text-xs font-medium text-slate-700"
            >
              Voting round title
            </label>
            <input
              id="poll-title"
              type="text"
              maxLength={80}
              disabled={savingPoll}
              value={pollTitle}
              onChange={(event) => setPollTitle(event.target.value)}
              placeholder="e.g., Next Week Menu Vote"
              className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="poll-deadline"
              className="block text-xs font-medium text-slate-700"
            >
              Closes at
            </label>
            <input
              id="poll-deadline"
              type="datetime-local"
              disabled={savingPoll}
              value={deadlineInput}
              onChange={(event) => setDeadlineInput(event.target.value)}
              className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-sm tabular-nums text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            />
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: '+6 hrs', hours: 6 },
                { label: '+24 hrs', hours: 24 },
                { label: '+3 days', hours: 72 },
                { label: '+7 days', hours: 168 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPresetHours(preset.hours)}
                  className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-semibold text-slate-800">
                Accepting votes
              </p>
              <p className="text-[11px] text-slate-500">
                Turn off to close voting immediately.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={pollIsOpen}
              onClick={() => setPollIsOpen((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                pollIsOpen ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  pollIsOpen ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <button
            type="submit"
            disabled={savingPoll}
            className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {savingPoll ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Saving deadline...</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>Save voting deadline</span>
              </>
            )}
          </button>
        </form>

        {/* Add Dish Form */}
        <form
          onSubmit={handleAddDish}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-6"
        >
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-base font-semibold text-slate-900">
              Add Dish Option
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              New dishes appear immediately on the student Dish Voting page.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="new-dish-name"
              className="block text-xs font-medium text-slate-700"
            >
              Dish name
            </label>
            <input
              id="new-dish-name"
              type="text"
              required
              maxLength={120}
              disabled={addingDish}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="e.g., Masala Dosa with Sambar"
              className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="new-dish-meal"
                className="block text-xs font-medium text-slate-700"
              >
                Meal slot
              </label>
              <select
                id="new-dish-meal"
                value={newMeal}
                disabled={addingDish}
                onChange={(event) => setNewMeal(event.target.value as MealType)}
                className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
              >
                {MEAL_ORDER.map((meal) => (
                  <option key={meal} value={meal}>
                    {MEAL_LABELS[meal]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">
                Dietary type
              </span>
              <div
                role="group"
                aria-label="Dietary type"
                className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
              >
                <button
                  type="button"
                  onClick={() => setNewIsVeg(true)}
                  className={`min-h-[34px] flex-1 cursor-pointer rounded-md px-3 text-xs font-medium transition-colors ${
                    newIsVeg
                      ? 'bg-white text-emerald-800 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Veg
                </button>
                <button
                  type="button"
                  onClick={() => setNewIsVeg(false)}
                  className={`min-h-[34px] flex-1 cursor-pointer rounded-md px-3 text-xs font-medium transition-colors ${
                    !newIsVeg
                      ? 'bg-white text-amber-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Non-veg
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={addingDish || !newName.trim()}
            className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {addingDish ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Adding dish...</span>
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add dish option</span>
              </>
            )}
          </button>
        </form>
      </div>

      {/* Dish Catalog */}
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="tablist"
            aria-label="Filter dishes by meal"
            className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
          >
            {(['all', ...MEAL_ORDER] as const).map((meal) => {
              const active = mealFilter === meal;
              return (
                <button
                  key={meal}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMealFilter(meal)}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{meal === 'all' ? 'All Meals' : MEAL_LABELS[meal]}</span>
                  <span className="rounded-full bg-slate-200/70 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                    {mealCounts[meal]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by dietary type"
              value={dietFilter}
              onChange={(event) =>
                setDietFilter(event.target.value as 'all' | 'veg' | 'non-veg')
              }
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="all">All types</option>
              <option value="veg">Veg only</option>
              <option value="non-veg">Non-veg only</option>
            </select>

            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search dishes..."
                aria-label="Search dishes"
                className="min-h-[38px] w-48 rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none sm:w-56"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="h-14 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : filteredDishes.length === 0 ? (
          <div className="py-10 text-center">
            <UtensilsCrossed className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-slate-900">
              {dishes.length === 0 ? 'No dishes added yet' : 'No matching dishes'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {dishes.length === 0
                ? 'Use the Add Dish Option form above to create your first voting option.'
                : 'Try adjusting your meal, dietary, or search filter.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-200">
            {filteredDishes.map((dish) => {
              const isEditing = editingId === dish.id;
              const isDeleting = confirmDeleteId === dish.id;
              const busy = busyId === dish.id;
              const dishVotes =
                (voteCounts[dish.id] ?? 0) +
                (voteCounts[dish.name.toLowerCase()] ?? 0);

              if (isEditing) {
                return (
                  <li key={dish.id} className="py-4">
                    <div className="flex flex-col gap-3 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        value={editName}
                        maxLength={120}
                        onChange={(e) => setEditName(e.target.value)}
                        aria-label="Edit dish name"
                        className="min-h-[38px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                      />
                      <select
                        value={editMeal}
                        onChange={(e) => setEditMeal(e.target.value as MealType)}
                        aria-label="Edit meal slot"
                        className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800"
                      >
                        {MEAL_ORDER.map((m) => (
                          <option key={m} value={m}>
                            {MEAL_LABELS[m]}
                          </option>
                        ))}
                      </select>
                      <select
                        value={editIsVeg ? 'veg' : 'non-veg'}
                        onChange={(e) => setEditIsVeg(e.target.value === 'veg')}
                        aria-label="Edit dietary type"
                        className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800"
                      >
                        <option value="veg">Veg</option>
                        <option value="non-veg">Non-veg</option>
                      </select>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSaveEdit(dish)}
                          className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-lg bg-indigo-600 px-3 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setEditingId(null)}
                          className="inline-flex min-h-[36px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </li>
                );
              }

              return (
                <li
                  key={dish.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-sm font-semibold ${
                        dish.active ? 'text-slate-900' : 'text-slate-400 line-through'
                      }`}
                    >
                      {dish.name}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>{MEAL_LABELS[dish.mealType]}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-medium ${
                          dish.isVeg ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {dish.isVeg ? 'Veg' : 'Non-veg'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {dishVotes} {dishVotes === 1 ? 'vote' : 'votes'}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleActive(dish)}
                      className={`min-h-[34px] cursor-pointer rounded-lg border px-3 text-xs font-medium transition-colors disabled:opacity-60 whitespace-nowrap ${
                        dish.active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {dish.active ? 'Active' : 'Hidden'}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => startEdit(dish)}
                      aria-label={`Edit ${dish.name}`}
                      className="inline-flex h-[34px] w-[34px] cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    >
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    {isDeleting ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteDish(dish)}
                          className="min-h-[34px] cursor-pointer rounded-lg bg-rose-600 px-2.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[34px] cursor-pointer rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteId(dish.id);
                          setEditingId(null);
                        }}
                        aria-label={`Delete ${dish.name}`}
                        className="inline-flex h-[34px] w-[34px] cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
