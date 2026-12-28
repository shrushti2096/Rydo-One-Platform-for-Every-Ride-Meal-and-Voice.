import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  EyeOff,
  Loader2,
  MessageSquareHeart,
  MessageSquareText,
  RefreshCw,
  User,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../../hooks/useAuth';
import {
  computeAgeHours,
  computeIsOverdue,
  formatAge,
  getApprovalState,
  isBusCategory,
  isMissingColumnError,
  isMissingTableError,
  parsePriority,
  parseStatus,
  type ApprovalState,
  type ComplaintPriority,
} from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { ComplaintStatus } from '../../types';

interface CoordinatorDashboardProps {
  onOpenComplaints?: () => void;
  onOpenComplaintDetails?: (complaintId: string) => void;
  onOpenFeedback?: () => void;
  onOpenProfile?: () => void;
  onOpenBoard?: () => void;
  onSignOut?: () => void;
}

interface RawComplaintRow {
  id?: string | number;
  title?: string | null;
  category?: string | null;
  priority?: string | null;
  location?: string | null;
  status?: string | null;
  is_public?: boolean | null;
  approved?: boolean | null;
  is_sensitive?: boolean | null;
  created_at?: string | null;
}

interface BusComplaintSummary {
  id: string;
  title: string;
  category: string;
  priority: ComplaintPriority;
  location: string | null;
  status: ComplaintStatus;
  approvalState: ApprovalState;
  createdAt: string;
  ageHours: number;
  isOverdue: boolean;
}

const COORDINATOR_SQL_SETUP = `-- Run /supabase/migrations/007_coordinator_bus_complaints.sql in the Supabase SQL Editor
-- after 004_complaints.sql so Bus Coordinators can read, approve/reject, and update
-- non-sensitive Bus / Transport complaints.`;

export default function CoordinatorDashboard({
  onOpenComplaints,
  onOpenComplaintDetails,
  onOpenFeedback,
  onOpenProfile,
  onOpenBoard,
}: CoordinatorDashboardProps) {
  const { user } = useAuth();

  const [items, setItems] = useState<BusComplaintSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadDashboard = useCallback(async (isManualRefresh = false) => {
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
      let rows: RawComplaintRow[] = [];

      // Strictly omit user IDs, names, emails, and tracking codes.
      const fullRes = await supabase
        .from('complaints')
        .select(
          'id, title, category, priority, location, status, is_public, approved, is_sensitive, created_at'
        )
        .eq('is_sensitive', false)
        .order('created_at', { ascending: false });

      if (!fullRes.error) {
        rows = (fullRes.data ?? []) as RawComplaintRow[];
      } else if (isMissingTableError(fullRes.error)) {
        setTableMissing(true);
        setItems([]);
        setLastUpdated(new Date());
        return;
      } else if (isMissingColumnError(fullRes.error)) {
        const fallbackRes = await supabase
          .from('complaints')
          .select('id, title, category, priority, location, status, is_public, approved, created_at')
          .order('created_at', { ascending: false });

        if (fallbackRes.error) {
          throw new Error(
            fallbackRes.error.message || 'Could not load bus complaints.'
          );
        }
        rows = (fallbackRes.data ?? []) as RawComplaintRow[];
      } else {
        throw new Error(
          fullRes.error.message || 'Could not load bus complaints.'
        );
      }

      setTableMissing(false);
      const nowMs = Date.now();
      const mapped: BusComplaintSummary[] = [];

      rows.forEach((row, idx) => {
        const category = row.category?.trim() || 'General';
        if (!isBusCategory(category) || row.is_sensitive === true) {
          return;
        }

        const status = parseStatus(row.status);
        const priority = parsePriority(row.priority);
        const createdAt = row.created_at ?? new Date().toISOString();
        const ageHours = computeAgeHours(createdAt, nowMs);
        const rawState = getApprovalState({
          is_public: row.is_public,
          is_sensitive: row.is_sensitive,
          approved: row.approved,
          category,
        });

        mapped.push({
          id: String(row.id ?? `bus-${idx}`),
          title: row.title?.trim() || 'Untitled bus complaint',
          category,
          priority,
          location: row.location?.trim() || null,
          status,
          approvalState: rawState === 'private' ? 'awaiting_review' : rawState,
          createdAt,
          ageHours,
          isOverdue: computeIsOverdue(status, priority, ageHours),
        });
      });

      setItems(mapped);
      setLastUpdated(new Date());
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not load bus coordinator summary from Supabase.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  useEffect(() => {
    if (!isSupabaseConfigured || tableMissing) return;

    const channel = supabase
      .channel('coordinator-dashboard-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'complaints' },
        () => void loadDashboard(true)
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadDashboard, tableMissing]);

  const counts = useMemo(() => {
    let open = 0;
    let resolved = 0;
    let overdue = 0;
    let awaitingReview = 0;

    for (const item of items) {
      if (item.status === 'resolved') {
        resolved += 1;
      } else {
        open += 1;
      }
      if (item.isOverdue) {
        overdue += 1;
      }
      if (item.approvalState === 'awaiting_review') {
        awaitingReview += 1;
      }
    }

    return { open, resolved, overdue, awaitingReview, total: items.length };
  }, [items]);

  const priorityQueue = useMemo(() => {
    return [...items]
      .filter((item) => item.status !== 'resolved' || item.approvalState === 'awaiting_review')
      .sort((a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1;
        if (
          (a.approvalState === 'awaiting_review') !==
          (b.approvalState === 'awaiting_review')
        ) {
          return a.approvalState === 'awaiting_review' ? -1 : 1;
        }
        return b.ageHours - a.ageHours;
      })
      .slice(0, 6);
  }, [items]);

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(COORDINATOR_SQL_SETUP);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      setCopiedSql(false);
    }
  }

  return (
    <div className="space-y-6">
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
            Bus Complaints Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {user ? `Signed in as ${user.fullName}. ` : ''}Track open, resolved,
            and overdue transport complaints in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadDashboard(true)}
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
              <MessageSquareText className="h-4 w-4" aria-hidden="true" />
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
          Bus complaints are strictly anonymous—no student names, emails, user
          IDs, or secret tracking codes are shown. Private sensitive reports
          stay restricted to the warden.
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
              Complaints table not found in Supabase yet
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run <span className="font-mono">004_complaints.sql</span> and{' '}
              <span className="font-mono">007_coordinator_bus_complaints.sql</span>{' '}
              in your Supabase SQL Editor.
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
                <span>SQL note copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy SQL note</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <section
        aria-label="Bus complaint counts"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Open</p>
            <Clock className="h-4 w-4 text-indigo-700" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              counts.open
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Pending, in progress, or escalated
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Resolved</p>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              counts.resolved
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loading ? '—' : `Out of ${counts.total} total bus reports`}
          </p>
        </div>

        <div
          className={`rounded-xl border p-5 ${
            !loading && counts.overdue > 0
              ? 'border-rose-200 bg-rose-50/70'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p
              className={`text-xs font-medium ${
                !loading && counts.overdue > 0 ? 'text-rose-800' : 'text-slate-500'
              }`}
            >
              Overdue
            </p>
            <AlertTriangle
              className={`h-4 w-4 ${
                !loading && counts.overdue > 0 ? 'text-rose-600' : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
          </div>
          <p
            className={`mt-2 text-3xl font-semibold tracking-tight tabular-nums ${
              !loading && counts.overdue > 0 ? 'text-rose-950' : 'text-slate-900'
            }`}
          >
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              counts.overdue
            )}
          </p>
          <p
            className={`mt-1 text-xs ${
              !loading && counts.overdue > 0 ? 'text-rose-800' : 'text-slate-500'
            }`}
          >
            Past 24h urgent / 72h normal SLA
          </p>
        </div>

        <div
          className={`rounded-xl border p-5 ${
            !loading && counts.awaitingReview > 0
              ? 'border-amber-200 bg-amber-50/70'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p
              className={`text-xs font-medium ${
                !loading && counts.awaitingReview > 0
                  ? 'text-amber-900'
                  : 'text-slate-500'
              }`}
            >
              Awaiting Approval
            </p>
            <MessageSquareText
              className={`h-4 w-4 ${
                !loading && counts.awaitingReview > 0
                  ? 'text-amber-600'
                  : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
          </div>
          <p
            className={`mt-2 text-3xl font-semibold tracking-tight tabular-nums ${
              !loading && counts.awaitingReview > 0
                ? 'text-amber-950'
                : 'text-slate-900'
            }`}
          >
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              counts.awaitingReview
            )}
          </p>
          <p
            className={`mt-1 text-xs ${
              !loading && counts.awaitingReview > 0
                ? 'text-amber-800'
                : 'text-slate-500'
            }`}
          >
            Needs review for public board
          </p>
        </div>
      </section>

      {/* Main Content */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Active Bus Complaints
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Overdue, urgent, and unapproved transport issues prioritized first.
              </p>
            </div>
            {onOpenComplaints && (
              <button
                type="button"
                onClick={onOpenComplaints}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-800 hover:underline whitespace-nowrap"
              >
                <span>Open full queue</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {loading ? (
            <div className="mt-4 space-y-3" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="h-16 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : priorityQueue.length === 0 ? (
            <div className="py-10 text-center">
              <CheckCircle2
                className="mx-auto h-7 w-7 text-emerald-500"
                aria-hidden="true"
              />
              <p className="mt-2 text-sm font-medium text-slate-900">
                All caught up
              </p>
              <p className="mt-1 text-xs text-slate-500">
                There are no open or unreviewed bus complaints right now.
              </p>
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-slate-200">
              {priorityQueue.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {item.category}
                      </span>
                      {item.location && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.location}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatAge(item.ageHours)}</span>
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
                          <span className="font-semibold text-amber-800">
                            Urgent
                          </span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={!onOpenComplaintDetails && !onOpenComplaints}
                      onClick={() => {
                        if (onOpenComplaintDetails) {
                          onOpenComplaintDetails(item.id);
                        } else {
                          onOpenComplaints?.();
                        }
                      }}
                      className={`mt-1 block truncate text-left text-sm font-semibold text-slate-900 ${
                        onOpenComplaintDetails || onOpenComplaints
                          ? 'cursor-pointer hover:text-indigo-700 hover:underline'
                          : 'cursor-default'
                      }`}
                    >
                      {item.title}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.approvalState === 'awaiting_review' && (
                      <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        Pending Review
                      </span>
                    )}
                    <StatusBadge status={item.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4">
          <h2 className="text-base font-semibold text-slate-900">
            Quick Actions
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Jump directly to review queues or your profile.
          </p>

          <div className="mt-4 space-y-2.5">
            {onOpenComplaints && (
              <button
                type="button"
                onClick={onOpenComplaints}
                className="flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-medium text-indigo-900 transition-colors hover:bg-indigo-100"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquareText className="h-4 w-4 text-indigo-700" aria-hidden="true" />
                  <span>Review Bus Complaints</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
              </button>
            )}
            {onOpenFeedback && (
              <button
                type="button"
                onClick={onOpenFeedback}
                className="flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquareHeart className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>Anonymous Bus Feedback</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              </button>
            )}
            {onOpenBoard && (
              <button
                type="button"
                onClick={onOpenBoard}
                className="flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquareText className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>Public Complaint Board</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              </button>
            )}
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
              >
                <span className="inline-flex items-center gap-2">
                  <User className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>My Profile</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
