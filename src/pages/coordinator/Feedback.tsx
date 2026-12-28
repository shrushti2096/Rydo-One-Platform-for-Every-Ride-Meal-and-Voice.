import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bus,
  Check,
  Copy,
  EyeOff,
  Loader2,
  MessageSquareHeart,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import { FeedbackSummaryPanel } from '../../components/FeedbackSummaryPanel';
import { isMissingTableError } from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface CoordinatorFeedbackProps {
  onBackToDashboard?: () => void;
  onOpenComplaints?: () => void;
}

interface RawFeedbackRow {
  id?: string | number;
  category?: string | null;
  rating?: number | string | null;
  message?: string | null;
  created_at?: string | null;
}

interface FeedbackEntry {
  id: string;
  category: string;
  rating: number;
  message: string;
  createdAt: string;
  isBusRelated: boolean;
}

type ScopeFilter = 'bus' | 'all';
type RatingFilter = 'all' | '5' | '4' | '3' | 'low';
type SortOrder = 'newest' | 'lowest' | 'highest';

const BUS_CATEGORY_PATTERN =
  /bus|transport|shuttle|driver|route|stop|commute|pickup|drop|timing/i;

const FEEDBACK_SQL_SETUP = `create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  category text not null default 'General',
  rating integer not null check (rating between 1 and 5),
  message text not null,
  created_at timestamptz not null default now()
);

alter table public.feedback enable row level security;

drop policy if exists "feedback_insert_public" on public.feedback;
create policy "feedback_insert_public"
  on public.feedback for insert to anon, authenticated with check (true);

drop policy if exists "feedback_staff_select" on public.feedback;
create policy "feedback_staff_select"
  on public.feedback for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.role) in ('warden', 'coordinator', 'admin', 'mess', 'mess_staff')));`;

function parseRating(raw: number | string | null | undefined): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 3;
  return Math.min(5, Math.max(1, Math.round(num)));
}

function RatingStars({ rating }: { rating: number }) {
  return (
    <div
      className="inline-flex items-center gap-0.5"
      aria-label={`${rating} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((value) => (
        <Star
          key={value}
          className={`h-3.5 w-3.5 ${
            value <= rating
              ? 'fill-amber-400 text-amber-500'
              : 'text-slate-200'
          }`}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

export default function CoordinatorFeedback({
  onBackToDashboard,
  onOpenComplaints,
}: CoordinatorFeedbackProps) {
  const [entries, setEntries] = useState<FeedbackEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [scope, setScope] = useState<ScopeFilter>('bus');
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [searchQuery, setSearchQuery] = useState('');

  const loadFeedback = useCallback(async (isManualRefresh = false) => {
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
      // Strictly anonymous query: never select user IDs, names, or emails.
      const { data, error: queryError } = await supabase
        .from('feedback')
        .select('id, category, rating, message, created_at')
        .order('created_at', { ascending: false });

      if (queryError) {
        if (isMissingTableError(queryError)) {
          setTableMissing(true);
          setEntries([]);
          setLastUpdated(new Date());
          return;
        }
        setError(queryError.message || 'Could not load anonymous bus feedback.');
        return;
      }

      setTableMissing(false);
      const rows = (data ?? []) as RawFeedbackRow[];
      const mapped: FeedbackEntry[] = rows
        .filter((row) => Boolean(row.message?.trim()))
        .map((row, idx) => {
          const category = row.category?.trim() || 'General';
          return {
            id: String(row.id ?? `fb-${idx}`),
            category,
            rating: parseRating(row.rating),
            message: row.message!.trim(),
            createdAt: row.created_at ?? new Date().toISOString(),
            isBusRelated: BUS_CATEGORY_PATTERN.test(category),
          };
        });

      setEntries(mapped);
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
    void loadFeedback(false);
  }, [loadFeedback]);

  useEffect(() => {
    if (!isSupabaseConfigured || tableMissing) return;

    const channel = supabase
      .channel('coordinator-feedback-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'feedback' },
        () => void loadFeedback(true)
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadFeedback, tableMissing]);

  const scopedEntries = useMemo(
    () =>
      scope === 'bus'
        ? entries.filter((item) => item.isBusRelated)
        : entries,
    [entries, scope]
  );

  const busCount = useMemo(
    () => entries.filter((item) => item.isBusRelated).length,
    [entries]
  );

  const stats = useMemo(() => {
    const total = scopedEntries.length;
    const starBuckets: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let sum = 0;
    let lowCount = 0;
    let fiveStarCount = 0;

    for (const item of scopedEntries) {
      sum += item.rating;
      starBuckets[item.rating] = (starBuckets[item.rating] ?? 0) + 1;
      if (item.rating <= 2) lowCount += 1;
      if (item.rating === 5) fiveStarCount += 1;
    }

    return {
      total,
      avg: total > 0 ? sum / total : 0,
      lowCount,
      fiveStarCount,
      starBuckets,
    };
  }, [scopedEntries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = scopedEntries.filter((item) => {
      if (ratingFilter === 'low' && item.rating > 2) return false;
      if (
        ratingFilter !== 'all' &&
        ratingFilter !== 'low' &&
        item.rating !== Number(ratingFilter)
      ) {
        return false;
      }
      if (q) {
        const hit =
          item.message.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    if (sortOrder === 'lowest') {
      return [...list].sort((a, b) => a.rating - b.rating);
    }
    if (sortOrder === 'highest') {
      return [...list].sort((a, b) => b.rating - a.rating);
    }
    return list;
  }, [scopedEntries, ratingFilter, searchQuery, sortOrder]);

  const hasFilters =
    ratingFilter !== 'all' || searchQuery.trim().length > 0;

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(FEEDBACK_SQL_SETUP);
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
            Bus Coordinator Portal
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
            Bus Feedback
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Read anonymous student ratings and suggestions about bus routes,
            punctuality, safety, and transport service.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Dashboard
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadFeedback(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          {onOpenComplaints && (
            <button
              type="button"
              onClick={onOpenComplaints}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Bus className="h-4 w-4" aria-hidden="true" />
              <span>Bus Complaints</span>
            </button>
          )}
        </div>
      </header>

      <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700">
        <EyeOff
          className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700"
          aria-hidden="true"
        />
        <span>
          Bus feedback is strictly anonymous. No student names, emails, or user
          IDs are ever stored or shown here.
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {tableMissing && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">
              No feedback table found in Supabase yet
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run <span className="font-mono">005_feedback.sql</span> in your
              Supabase SQL Editor to enable live anonymous feedback.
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

      <FeedbackSummaryPanel
        category="bus"
        scopeLabel="Bus & transport feedback"
      />

      {/* KPI Cards */}
      <section
        aria-label="Bus feedback summary"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">
            {scope === 'bus' ? 'Bus Responses' : 'All Responses'}
          </p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              stats.total
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500">Anonymous submissions</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Average Rating</p>
          <div className="mt-2 flex items-baseline gap-2">
            <p className="text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {loading ? '—' : stats.total > 0 ? stats.avg.toFixed(1) : '—'}
            </p>
            {!loading && stats.total > 0 && (
              <span className="text-xs text-slate-500">/ 5.0</span>
            )}
          </div>
          {!loading && stats.total > 0 ? (
            <div className="mt-1.5">
              <RatingStars rating={Math.round(stats.avg)} />
            </div>
          ) : (
            <p className="mt-1 text-xs text-slate-500">No ratings yet</p>
          )}
        </div>

        <div
          className={`rounded-xl border p-5 ${
            !loading && stats.lowCount > 0
              ? 'border-amber-200 bg-amber-50/60'
              : 'border-slate-200 bg-white'
          }`}
        >
          <p
            className={`text-xs font-medium ${
              !loading && stats.lowCount > 0
                ? 'text-amber-900'
                : 'text-slate-500'
            }`}
          >
            Needs Attention (1–2★)
          </p>
          <p
            className={`mt-2 text-3xl font-semibold tracking-tight tabular-nums ${
              !loading && stats.lowCount > 0
                ? 'text-amber-950'
                : 'text-slate-900'
            }`}
          >
            {loading ? '—' : stats.lowCount}
          </p>
          <p
            className={`mt-1 text-xs ${
              !loading && stats.lowCount > 0
                ? 'text-amber-800'
                : 'text-slate-500'
            }`}
          >
            Low transport ratings
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">5-Star Ratings</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? '—' : stats.fiveStarCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Smooth rides</p>
        </div>
      </section>

      {/* Rating Distribution */}
      {!loading && stats.total > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-base font-semibold text-slate-900">
            Rating Distribution
          </h2>
          <div className="mt-4 space-y-2.5">
            {[5, 4, 3, 2, 1].map((star) => {
              const count = stats.starBuckets[star] ?? 0;
              const pct =
                stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;
              return (
                <div key={star} className="flex items-center gap-3 text-xs">
                  <span className="inline-flex w-10 shrink-0 items-center gap-1 font-medium text-slate-700 tabular-nums">
                    {star}
                    <Star
                      className="h-3 w-3 fill-amber-400 text-amber-500"
                      aria-hidden="true"
                    />
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right text-slate-600 tabular-nums">
                    {count} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Filters Toolbar */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div
            role="group"
            aria-label="Feedback scope"
            className="flex items-center gap-1 self-start rounded-lg bg-slate-100 p-1 md:self-auto"
          >
            <button
              type="button"
              onClick={() => setScope('bus')}
              className={`min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                scope === 'bus'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bus &amp; Transport ({busCount})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                scope === 'all'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Topics ({entries.length})
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Filter feedback by rating"
            className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
          >
            {(
              [
                { value: 'all', label: 'All' },
                { value: '5', label: '5★' },
                { value: '4', label: '4★' },
                { value: '3', label: '3★' },
                { value: 'low', label: '1–2★' },
              ] as const
            ).map((option) => {
              const active = ratingFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setRatingFilter(option.value)}
                  className={`min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
          <div className="relative flex-1 sm:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search bus feedback..."
              aria-label="Search bus feedback"
              className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute inset-y-0 right-0 flex w-9 cursor-pointer items-center justify-center text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-600">
            <select
              aria-label="Sort feedback"
              value={sortOrder}
              onChange={(event) => setSortOrder(event.target.value as SortOrder)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-600 focus:outline-none"
            >
              <option value="newest">Newest first</option>
              <option value="lowest">Lowest rated</option>
              <option value="highest">Highest rated</option>
            </select>

            <span className="font-mono tabular-nums whitespace-nowrap">
              {filteredEntries.length}{' '}
              {filteredEntries.length === 1 ? 'entry' : 'entries'}
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setRatingFilter('all');
                  setSearchQuery('');
                }}
                className="cursor-pointer font-medium text-indigo-700 hover:text-indigo-800 hover:underline whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Feedback Feed */}
      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : scopedEntries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <MessageSquareHeart
            className="mx-auto h-7 w-7 text-slate-400"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            {scope === 'bus'
              ? 'No bus feedback yet'
              : 'No anonymous feedback yet'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            When students submit anonymous ratings and suggestions about bus
            routes or transport service, they will appear here automatically in
            real time.
          </p>
          {scope === 'bus' && entries.length > 0 && (
            <button
              type="button"
              onClick={() => setScope('all')}
              className="mt-4 inline-flex min-h-[38px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              Show all {entries.length} feedback items
            </button>
          )}
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            No feedback matches your filters
          </p>
          <button
            type="button"
            onClick={() => {
              setRatingFilter('all');
              setSearchQuery('');
            }}
            className="mt-3 inline-flex min-h-[38px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredEntries.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium text-slate-800">Anonymous</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-indigo-700">
                    {item.category}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {new Date(item.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <RatingStars rating={item.rating} />
              </div>
              <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                {item.message}
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
