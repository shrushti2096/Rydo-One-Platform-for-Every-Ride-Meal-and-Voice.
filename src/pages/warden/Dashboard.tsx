import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderOpen,
  Loader2,
  MapPin,
  MessageSquareText,
  RefreshCw,
  User,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';
import { TomorrowMenuNotification } from '../../components/TomorrowMenuNotification';
import { useAuth } from '../../hooks/useAuth';
import { useTomorrowMenu } from '../../hooks/useTomorrowMenu';
import {
  getDepartureAlertTitle,
  getDirectionPathLabel,
  type TripDirection,
} from '../../lib/busEta';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { ComplaintStatus } from '../../types';

interface WardenDashboardProps {
  onOpenLiveBus?: () => void;
  onOpenMessMenu?: () => void;
  onOpenComplaints?: () => void;
  onOpenComplaintDetails?: (complaintId: string) => void;
  onOpenFeedback?: () => void;
  onOpenProfile?: () => void;
  onOpenBoard?: () => void;
  onSignOut?: () => void;
}

interface ActiveBusTripSummary {
  id: string;
  routeCode: string;
  direction: TripDirection | null;
}

interface ComplaintSummaryRow {
  id?: string | number;
  title?: string | null;
  category?: string | null;
  priority?: string | null;
  location?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

interface NormalizedComplaint {
  id: string;
  title: string;
  category: string;
  priority: 'normal' | 'urgent';
  location: string | null;
  status: ComplaintStatus;
  createdAt: string;
  ageHours: number;
  isOverdue: boolean;
}

const VALID_STATUSES: ComplaintStatus[] = [
  'pending',
  'in_progress',
  'resolved',
  'escalated',
];

const URGENT_SLA_HOURS = 24;
const NORMAL_SLA_HOURS = 72;

function isMissingTableError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  return /could not find the table|does not exist|schema cache/i.test(
    error.message ?? ''
  );
}

function parseStatus(raw?: string | null): ComplaintStatus {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (VALID_STATUSES.includes(cleaned as ComplaintStatus)) {
    return cleaned as ComplaintStatus;
  }
  return 'pending';
}

function parsePriority(raw?: string | null): 'normal' | 'urgent' {
  return (raw ?? '').trim().toLowerCase() === 'urgent' ? 'urgent' : 'normal';
}

function formatAge(ageHours: number): string {
  if (ageHours < 1) return 'Just now';
  if (ageHours < 24) return `${Math.floor(ageHours)}h ago`;
  const days = Math.floor(ageHours / 24);
  return `${days}d ago`;
}

export default function WardenDashboard({
  onOpenLiveBus,
  onOpenMessMenu,
  onOpenComplaints,
  onOpenComplaintDetails,
  onOpenFeedback,
  onOpenProfile,
  onOpenBoard,
}: WardenDashboardProps) {
  const { user } = useAuth();
  const { summary: tomorrowMenu, refresh: refreshTomorrowMenu } = useTomorrowMenu({
    enabled: Boolean(user),
    channelKey: 'warden-dashboard',
  });

  const [complaints, setComplaints] = useState<NormalizedComplaint[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [activeBusTrip, setActiveBusTrip] = useState<ActiveBusTripSummary | null>(null);

  const loadActiveBusTrip = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const { data, error: tripErr } = await supabase
        .from('bus_trips')
        .select('id, route_code, direction')
        .eq('status', 'active')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (tripErr) {
        if (isMissingTableError(tripErr)) {
          setActiveBusTrip(null);
        }
        return;
      }

      if (!data) {
        setActiveBusTrip(null);
        return;
      }

      const dir: TripDirection | null =
        data.direction === 'to_college' || data.direction === 'to_hostel'
          ? data.direction
          : null;
      setActiveBusTrip({
        id: String(data.id),
        routeCode: String(data.route_code),
        direction: dir,
      });
    } catch {
      // Keep previous shuttle status on transient network failure.
    }
  }, []);

  const loadComplaints = useCallback(async (isManualRefresh = false) => {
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
      // Strictly omit names, emails, student IDs, and secret tracking codes.
      const { data, error: queryError } = await supabase
        .from('complaints')
        .select('id, title, category, priority, location, status, created_at, updated_at')
        .order('created_at', { ascending: false });

      if (queryError) {
        if (isMissingTableError(queryError)) {
          setTableMissing(true);
          setComplaints([]);
          setLastUpdated(new Date());
          return;
        }
        setError(
          queryError.message ||
            'Could not load complaints for the warden dashboard.'
        );
        return;
      }

      setTableMissing(false);
      const nowMs = Date.now();
      const rows = (data ?? []) as ComplaintSummaryRow[];

      const mapped: NormalizedComplaint[] = rows.map((row, idx) => {
        const status = parseStatus(row.status);
        const priority = parsePriority(row.priority);
        const createdAt = row.created_at ?? new Date().toISOString();
        const createdMs = Date.parse(createdAt);
        const ageHours = Number.isNaN(createdMs)
          ? 0
          : Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60));
        const slaHours =
          priority === 'urgent' ? URGENT_SLA_HOURS : NORMAL_SLA_HOURS;
        const isOverdue = status !== 'resolved' && ageHours >= slaHours;

        return {
          id: String(row.id ?? `complaint-${idx}`),
          title: row.title?.trim() || 'Untitled complaint',
          category: row.category?.trim() || 'General',
          priority,
          location: row.location?.trim() || null,
          status,
          createdAt,
          ageHours,
          isOverdue,
        };
      });

      setComplaints(mapped);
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
    void loadComplaints(false);
    void loadActiveBusTrip();
  }, [loadComplaints, loadActiveBusTrip]);

  // Keep dashboard counts and active bus status live.
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('warden-dashboard-complaints')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'complaints' },
        () => {
          void loadComplaints(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bus_trips' },
        () => {
          void loadActiveBusTrip();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadComplaints, loadActiveBusTrip]);

  const counts = useMemo(() => {
    let pending = 0;
    let open = 0;
    let resolved = 0;
    let overdue = 0;
    let escalated = 0;

    for (const item of complaints) {
      if (item.status === 'pending') {
        pending += 1;
      } else if (item.status === 'in_progress') {
        open += 1;
      } else if (item.status === 'escalated') {
        open += 1;
        escalated += 1;
      } else if (item.status === 'resolved') {
        resolved += 1;
      }

      if (item.isOverdue) {
        overdue += 1;
      }
    }

    return {
      total: complaints.length,
      pending,
      open,
      resolved,
      overdue,
      escalated,
    };
  }, [complaints]);

  const attentionList = useMemo(() => {
    return complaints
      .filter((item) => item.isOverdue || item.status === 'escalated')
      .sort((a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1;
        return b.ageHours - a.ageHours;
      })
      .slice(0, 6);
  }, [complaints]);

  const categorySummary = useMemo(() => {
    const map = new Map<string, { category: string; total: number; unresolved: number }>();
    for (const item of complaints) {
      const existing = map.get(item.category) ?? {
        category: item.category,
        total: 0,
        unresolved: 0,
      };
      existing.total += 1;
      if (item.status !== 'resolved') {
        existing.unresolved += 1;
      }
      map.set(item.category, existing);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.unresolved - a.unresolved || b.total - a.total
    );
  }, [complaints]);

  const resolutionRate =
    counts.total > 0 ? Math.round((counts.resolved / counts.total) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="rydo-hero-surface flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-end sm:justify-between sm:p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-indigo-700">
            Warden Portal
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
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Warden Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {user ? `Signed in as ${user.fullName}. ` : ''}Counts for pending,
            open, resolved, and overdue complaints (room, other &amp; sensitive;
            bus and mess are view only on the board).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenLiveBus && (
            <button
              type="button"
              onClick={onOpenLiveBus}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/90 px-3.5 py-2 text-sm font-medium text-indigo-800 shadow-xs transition-all hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>Live Bus</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              void loadComplaints(true);
              void loadActiveBusTrip();
              void refreshTomorrowMenu();
            }}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white/90 px-3.5 py-2 text-sm font-medium text-slate-800 shadow-xs transition-all hover:bg-white hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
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
              className="rydo-btn-primary inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              <span>Review Complaints</span>
            </button>
          )}

          {onOpenBoard && (
            <button
              type="button"
              onClick={onOpenBoard}
              className={`inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
                onOpenComplaints
                  ? 'border border-slate-200 bg-white/90 text-slate-800 shadow-xs hover:bg-white hover:border-slate-300'
                  : 'rydo-btn-primary font-semibold'
              }`}
            >
              <MessageSquareText className="h-4 w-4" aria-hidden="true" />
              <span>Complaint Board</span>
            </button>
          )}
        </div>
      </header>

      {activeBusTrip && (
        <section
          aria-label="Active shuttle alert"
          className="rydo-banner-enter flex flex-col gap-3 rounded-2xl border border-emerald-200/90 bg-gradient-to-r from-emerald-50/90 via-white to-indigo-50/50 px-5 py-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
              <p className="text-sm font-semibold text-emerald-950">
                Shuttle Live · {activeBusTrip.routeCode} ({getDirectionPathLabel(activeBusTrip.direction)})
              </p>
            </div>
            <p className="text-xs text-emerald-900">
              {getDepartureAlertTitle(activeBusTrip.direction)}
            </p>
          </div>
          {onOpenLiveBus && (
            <button
              type="button"
              onClick={onOpenLiveBus}
              className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-all hover:from-emerald-700 hover:to-emerald-800 whitespace-nowrap"
            >
              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open Live Bus</span>
            </button>
          )}
        </section>
      )}

      {tomorrowMenu && (
        <TomorrowMenuNotification
          summary={tomorrowMenu}
          variant="card"
          kickerLabel="Warden menu briefing"
          subtitle="Tomorrow's scheduled breakfast, lunch, snacks, and dinner published by mess staff."
          defaultExpanded
          showDesktopAlertButton
          onOpenMenu={onOpenMessMenu}
        />
      )}

      {error && (
        <div
          role="alert"
          className="rydo-banner-enter flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-xs"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      {tableMissing && (
        <div className="rydo-card rounded-2xl px-4 py-3.5 text-sm text-slate-700">
          <p className="font-medium text-slate-900">
            No complaints table found in Supabase yet
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            Once the <span className="font-mono">public.complaints</span> table
            is created and complaints are submitted, live counts will appear
            here automatically.
          </p>
        </div>
      )}

      {/* Primary KPI Strip: Pending, Open, Resolved, Overdue */}
      <section
        aria-label="Complaint counts"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rydo-tint-amber rydo-card-hover rydo-card-rise rounded-2xl p-5 shadow-xs" style={{ animationDelay: '30ms' }}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-800">Pending</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 text-white shadow-xs">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-amber-950 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-amber-500" aria-hidden="true" />
            ) : (
              counts.pending
            )}
          </p>
          <p className="mt-1 text-xs text-amber-800/80">
            Awaiting first review
          </p>
        </div>

        <div className="rydo-tint-blue rydo-card-hover rydo-card-rise rounded-2xl p-5 shadow-xs" style={{ animationDelay: '75ms' }}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-blue-800">Open</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-xs">
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-blue-500" aria-hidden="true" />
            ) : (
              counts.open
            )}
          </p>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            In progress &amp; escalated
            {counts.escalated > 0 ? ` (${counts.escalated} escalated)` : ''}
          </p>
        </div>

        <div className="rydo-tint-mint rydo-card-hover rydo-card-rise rounded-2xl p-5 shadow-xs" style={{ animationDelay: '120ms' }}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-emerald-800">Resolved</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-xs">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-emerald-500" aria-hidden="true" />
            ) : (
              counts.resolved
            )}
          </p>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {loading ? '—' : `${resolutionRate}% of ${counts.total} total`}
          </p>
        </div>

        <div
          className="rydo-tint-rose rydo-card-hover rydo-card-rise rounded-2xl p-5 shadow-xs"
          style={{ animationDelay: '165ms' }}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-rose-800">
              Overdue
            </p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-rose-700 text-white shadow-xs">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-rose-950 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-rose-500" aria-hidden="true" />
            ) : (
              counts.overdue
            )}
          </p>
          <p className="mt-1 text-xs text-rose-800/80">
            Past {URGENT_SLA_HOURS}h urgent / {NORMAL_SLA_HOURS}h normal
          </p>
        </div>
      </section>

      {/* Progress Breakdown Bar */}
      <section className="rydo-tint-iris rydo-card-rise rounded-2xl p-6 shadow-xs" style={{ animationDelay: '190ms' }}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Resolution Progress
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Distribution of all complaints across pending, open, and resolved
              states.
            </p>
          </div>
          <p className="text-sm font-semibold text-slate-900 tabular-nums">
            {loading ? '—' : `${counts.total} total`}
          </p>
        </div>

        <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
          {!loading && counts.total > 0 && (
            <>
              <div
                className="h-full bg-amber-500 transition-all duration-300"
                style={{ width: `${(counts.pending / counts.total) * 100}%` }}
                title={`Pending: ${counts.pending}`}
              />
              <div
                className="h-full bg-indigo-600 transition-all duration-300"
                style={{ width: `${(counts.open / counts.total) * 100}%` }}
                title={`Open: ${counts.open}`}
              />
              <div
                className="h-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${(counts.resolved / counts.total) * 100}%` }}
                title={`Resolved: ${counts.resolved}`}
              />
            </>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-5 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" aria-hidden="true" />
            Pending ({counts.pending})
          </span>
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" aria-hidden="true" />
            Open ({counts.open})
          </span>
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
            Resolved ({counts.resolved})
          </span>
        </div>
      </section>

      {/* Attention Needed + Category Breakdown */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        <section className="rydo-tint-coral rydo-card-rise rounded-2xl p-6 shadow-xs lg:col-span-7" style={{ animationDelay: '215ms' }}>
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Needs Attention
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Overdue and escalated complaints ordered by urgency.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {attentionList.length} shown
            </span>
          </div>

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="rydo-skeleton h-16 rounded-xl"
                />
              ))}
            </div>
          ) : attentionList.length === 0 ? (
            <div className="py-10 text-center">
              <CheckCircle2
                className="mx-auto h-6 w-6 text-emerald-600"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-medium text-slate-900">
                No overdue or escalated complaints
              </p>
              <p className="mt-1 text-xs text-slate-500">
                All active complaints are currently within their response
                window.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200">
              {attentionList.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-4"
                >
                  <div className="min-w-0 flex-1">
                    {onOpenComplaintDetails ? (
                      <button
                        type="button"
                        onClick={() => onOpenComplaintDetails(item.id)}
                        className="block max-w-full cursor-pointer truncate text-left text-sm font-semibold text-slate-900 hover:text-indigo-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                      >
                        {item.title}
                      </button>
                    ) : (
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {item.title}
                      </p>
                    )}
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span>{item.category}</span>
                      {item.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.location}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatAge(item.ageHours)}
                      </span>
                      {item.isOverdue && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-rose-700">
                            Overdue
                          </span>
                        </>
                      )}
                      {item.priority === 'urgent' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-amber-800">
                            Urgent
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <StatusBadge status={item.status} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rydo-tint-sky rydo-card-rise rounded-2xl p-6 shadow-xs lg:col-span-5" style={{ animationDelay: '245ms' }}>
          <div className="border-b border-slate-200/80 pb-4">
            <h2 className="text-base font-semibold text-slate-900">
              By Category
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Unresolved vs total complaints per hostel area.
            </p>
          </div>

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="rydo-skeleton h-10 rounded-xl"
                />
              ))}
            </div>
          ) : categorySummary.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              No complaint categories to display yet.
            </p>
          ) : (
            <ul className="mt-4 space-y-3.5">
              {categorySummary.map((row) => {
                const share =
                  row.total > 0
                    ? Math.round((row.unresolved / row.total) * 100)
                    : 0;
                return (
                  <li key={row.category} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-slate-800">
                        {row.category}
                      </span>
                      <span className="shrink-0 text-slate-600 tabular-nums">
                        <span className="font-semibold text-slate-900">
                          {row.unresolved}
                        </span>{' '}
                        open / {row.total}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                        style={{ width: `${share}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {(onOpenLiveBus || onOpenMessMenu || onOpenComplaints || onOpenBoard || onOpenFeedback || onOpenProfile) && (
            <div className="mt-6 flex flex-col gap-2.5 border-t border-slate-200/80 pt-4">
              {onOpenLiveBus && (
                <button
                  type="button"
                  onClick={onOpenLiveBus}
                  className="group flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-xl border border-emerald-200/90 bg-emerald-50/80 px-3.5 py-2 text-xs font-semibold text-emerald-950 transition-all hover:bg-emerald-100/90"
                >
                  <span className="inline-flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    <span>Open Live Bus Map</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-emerald-700 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </button>
              )}
              {onOpenMessMenu && (
                <button
                  type="button"
                  onClick={onOpenMessMenu}
                  className="group flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-xl border border-amber-200/90 bg-amber-50/85 px-3.5 py-2 text-xs font-semibold text-amber-900 transition-all hover:bg-amber-100"
                >
                  <span>View Tomorrow&apos;s &amp; Full Mess Menu</span>
                  <ArrowRight className="h-3.5 w-3.5 text-amber-700 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </button>
              )}
              {onOpenComplaints && (
                <button
                  type="button"
                  onClick={onOpenComplaints}
                  className="group flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-xl border border-indigo-200/90 bg-indigo-50/80 px-3.5 py-2 text-xs font-semibold text-indigo-900 transition-all hover:bg-indigo-100/90"
                >
                  <span>Review &amp; approve complaints</span>
                  <ArrowRight className="h-3.5 w-3.5 text-indigo-700 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </button>
              )}
              {onOpenBoard && (
                <button
                  type="button"
                  onClick={onOpenBoard}
                  className="group flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-xl border border-iris-200/90 bg-iris-50/85 px-3.5 py-2 text-xs font-semibold text-iris-800 transition-all hover:bg-iris-100"
                >
                  <span>Open public Complaint Board</span>
                  <ArrowRight className="h-3.5 w-3.5 text-iris-600 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </button>
              )}
              {onOpenFeedback && (
                <button
                  type="button"
                  onClick={onOpenFeedback}
                  className="group flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-xl border border-amber-200/90 bg-amber-50/85 px-3.5 py-2 text-xs font-semibold text-amber-900 transition-all hover:bg-amber-100"
                >
                  <span>Read General Feedback</span>
                  <ArrowRight className="h-3.5 w-3.5 text-amber-600 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </button>
              )}
              {onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="group flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-xl border border-sky-200/90 bg-sky-50/85 px-3.5 py-2 text-xs font-semibold text-sky-700 transition-all hover:bg-sky-100"
                >
                  <span className="inline-flex items-center gap-2">
                    <User className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                    <span>My Profile</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-sky-600 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
