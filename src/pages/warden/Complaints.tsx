import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  EyeOff,
  Loader2,
  Lock,
  MessageSquareText,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';
import {
  COMPLAINTS_SQL_SETUP,
  computeAgeHours,
  computeIsOverdue,
  formatAge,
  getApprovalState,
  isBusOrMessCategory,
  isMissingColumnError,
  isMissingTableError,
  parsePriority,
  parseStatus,
  type ApprovalState,
  type ComplaintPriority,
} from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { ComplaintStatus } from '../../types';

interface WardenComplaintsProps {
  onOpenDetails: (complaintId: string) => void;
  onOpenBoard?: () => void;
  onBackToDashboard?: () => void;
}

interface RawComplaintRow {
  id?: string | number;
  title?: string | null;
  description?: string | null;
  category?: string | null;
  priority?: string | null;
  location?: string | null;
  status?: string | null;
  resolution_note?: string | null;
  is_public?: boolean | null;
  approved?: boolean | null;
  is_sensitive?: boolean | null;
  rejection_reason?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

interface WardenComplaintItem {
  id: string;
  title: string;
  description: string;
  category: string;
  priority: ComplaintPriority;
  location: string | null;
  status: ComplaintStatus;
  approvalState: ApprovalState;
  isPrivate: boolean;
  rejectionReason: string | null;
  createdAt: string;
  ageHours: number;
  isOverdue: boolean;
}

type QueueFilter = 'all' | 'awaiting_review' | 'approved' | 'rejected' | 'private';

export default function WardenComplaints({
  onOpenDetails,
  onOpenBoard,
  onBackToDashboard,
}: WardenComplaintsProps) {
  const [items, setItems] = useState<WardenComplaintItem[]>([]);
  const [excludedBusMessCount, setExcludedBusMessCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [missingModerationCols, setMissingModerationCols] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [tab, setTab] = useState<QueueFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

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
      let rows: RawComplaintRow[] = [];
      let lacksColumns = false;

      // Strictly omit student names, emails, student IDs, and secret tracking codes.
      const fullRes = await supabase
        .from('complaints')
        .select(
          'id, title, description, category, priority, location, status, resolution_note, is_public, approved, is_sensitive, rejection_reason, created_at, updated_at'
        )
        .order('created_at', { ascending: false });

      if (!fullRes.error) {
        rows = (fullRes.data ?? []) as RawComplaintRow[];
      } else if (isMissingTableError(fullRes.error)) {
        setTableMissing(true);
        setMissingModerationCols(false);
        setItems([]);
        setExcludedBusMessCount(0);
        setLastUpdated(new Date());
        return;
      } else if (isMissingColumnError(fullRes.error)) {
        lacksColumns = true;
        const midRes = await supabase
          .from('complaints')
          .select(
            'id, title, description, category, priority, location, status, resolution_note, is_public, approved, created_at, updated_at'
          )
          .order('created_at', { ascending: false });

        if (!midRes.error) {
          rows = (midRes.data ?? []) as RawComplaintRow[];
          lacksColumns = false;
        } else if (isMissingColumnError(midRes.error)) {
          const basicRes = await supabase
            .from('complaints')
            .select(
              'id, title, description, category, priority, location, status, resolution_note, created_at, updated_at'
            )
            .order('created_at', { ascending: false });

          if (basicRes.error) {
            throw new Error(
              basicRes.error.message || 'Could not load hostel complaints.'
            );
          }
          rows = (basicRes.data ?? []) as RawComplaintRow[];
        } else {
          throw new Error(
            midRes.error.message || 'Could not load hostel complaints.'
          );
        }
      } else {
        throw new Error(
          fullRes.error.message || 'Could not load hostel complaints.'
        );
      }

      setTableMissing(false);
      setMissingModerationCols(lacksColumns);

      const nowMs = Date.now();
      let busMessSkipped = 0;
      const mapped: WardenComplaintItem[] = [];

      rows.forEach((row, idx) => {
        const category = row.category?.trim() || 'General';
        if (isBusOrMessCategory(category)) {
          busMessSkipped += 1;
          return;
        }

        const status = parseStatus(row.status);
        const priority = parsePriority(row.priority);
        const createdAt = row.created_at ?? new Date().toISOString();
        const ageHours = computeAgeHours(createdAt, nowMs);
        const approvalState = getApprovalState({
          is_public: row.is_public,
          is_sensitive: row.is_sensitive,
          approved: row.approved,
          category,
        });

        mapped.push({
          id: String(row.id ?? `complaint-${idx}`),
          title: row.title?.trim() || 'Untitled complaint',
          description: row.description?.trim() || '',
          category,
          priority,
          location: row.location?.trim() || null,
          status,
          approvalState,
          isPrivate: approvalState === 'private',
          rejectionReason: row.rejection_reason?.trim() || null,
          createdAt,
          ageHours,
          isOverdue: computeIsOverdue(status, priority, ageHours),
        });
      });

      setItems(mapped);
      setExcludedBusMessCount(busMessSkipped);
      setLastUpdated(new Date());
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not load complaints from Supabase.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadComplaints(false);
  }, [loadComplaints]);

  useEffect(() => {
    if (!isSupabaseConfigured || tableMissing) return;

    const channel = supabase
      .channel('warden-complaints-queue')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'complaints' },
        () => {
          void loadComplaints(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadComplaints, tableMissing]);

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(COMPLAINTS_SQL_SETUP);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      setCopiedSql(false);
    }
  }

  async function handleApprove(item: WardenComplaintItem) {
    if (item.isPrivate) return;
    setActionBusyId(item.id);
    setError(null);
    setNotice(null);

    try {
      const nowIso = new Date().toISOString();
      const { error: updateErr } = await supabase
        .from('complaints')
        .update({
          approved: true,
          is_public: true,
          rejection_reason: null,
          updated_at: nowIso,
        })
        .eq('id', item.id);

      if (updateErr) {
        if (isMissingColumnError(updateErr)) {
          // Retry without rejection_reason if older schema is used.
          const retry = await supabase
            .from('complaints')
            .update({
              approved: true,
              is_public: true,
              updated_at: nowIso,
            })
            .eq('id', item.id);

          if (retry.error) {
            setError(
              'Add the approved and is_public columns to public.complaints in Supabase to approve complaints.'
            );
            setMissingModerationCols(true);
            return;
          }
        } else {
          throw new Error(updateErr.message || 'Could not approve complaint.');
        }
      }

      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                approvalState: 'approved',
                rejectionReason: null,
              }
            : row
        )
      );
      setNotice(`Approved "${item.title}" for the anonymous Complaint Board.`);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not approve complaint.'
      );
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleConfirmReject(item: WardenComplaintItem) {
    setActionBusyId(item.id);
    setError(null);
    setNotice(null);

    const reason = rejectReason.trim();
    const nowIso = new Date().toISOString();

    try {
      const payload: Record<string, unknown> = {
        approved: false,
        is_public: false,
        updated_at: nowIso,
      };
      if (reason) {
        payload.rejection_reason = reason;
        payload.resolution_note = reason;
      }

      const { error: updateErr } = await supabase
        .from('complaints')
        .update(payload)
        .eq('id', item.id);

      if (updateErr) {
        if (isMissingColumnError(updateErr)) {
          const fallbackPayload: Record<string, unknown> = {
            approved: false,
            is_public: false,
            updated_at: nowIso,
          };
          if (reason) {
            fallbackPayload.resolution_note = reason;
          }
          const retry = await supabase
            .from('complaints')
            .update(fallbackPayload)
            .eq('id', item.id);

          if (retry.error) {
            setError(
              'Add the approved and is_public columns to public.complaints in Supabase to reject complaints.'
            );
            setMissingModerationCols(true);
            return;
          }
        } else {
          throw new Error(updateErr.message || 'Could not reject complaint.');
        }
      }

      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                approvalState: 'rejected',
                rejectionReason: reason || row.rejectionReason,
              }
            : row
        )
      );
      setRejectingId(null);
      setRejectReason('');
      setNotice(`Rejected "${item.title}". It will not appear on the public board.`);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not reject complaint.'
      );
    } finally {
      setActionBusyId(null);
    }
  }

  const tabCounts = useMemo(() => {
    const counts = {
      all: items.length,
      awaiting_review: 0,
      approved: 0,
      rejected: 0,
      private: 0,
    };
    for (const item of items) {
      counts[item.approvalState] += 1;
    }
    return counts;
  }, [items]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) set.add(item.category);
    return Array.from(set).sort();
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (tab !== 'all' && item.approvalState !== tab) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (q) {
        const hit =
          item.title.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          (item.location?.toLowerCase().includes(q) ?? false);
        if (!hit) return false;
      }
      return true;
    });
  }, [items, tab, categoryFilter, searchQuery]);

  const hasFilters =
    tab !== 'all' || categoryFilter !== 'all' || searchQuery.trim().length > 0;

  function renderApprovalBadge(state: ApprovalState) {
    if (state === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          Approved
        </span>
      );
    }
    if (state === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
          <XCircle className="h-3 w-3" aria-hidden="true" />
          Rejected
        </span>
      );
    }
    if (state === 'private') {
      return (
        <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">
          <Lock className="h-3 w-3 text-slate-600" aria-hidden="true" />
          Private · Sensitive
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
        Awaiting Review
      </span>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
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
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Room &amp; Other Complaints
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Approve or reject room and hostel complaints for the public board,
            and confidentially read private sensitive reports.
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
            onClick={() => void loadComplaints(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          {onOpenBoard && (
            <button
              type="button"
              onClick={onOpenBoard}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <MessageSquareText className="h-4 w-4" aria-hidden="true" />
              <span>Complaint Board</span>
            </button>
          )}
        </div>
      </header>

      {/* Privacy & Scope Notice */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-xs text-slate-700 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <EyeOff
            className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700"
            aria-hidden="true"
          />
          <span>
            Complaints are strictly anonymous—no student names, emails, or
            tracking codes are shown. Private sensitive items are never
            published publicly.
            {excludedBusMessCount > 0 && (
              <>
                {' '}
                <span className="font-medium text-slate-900 tabular-nums">
                  {excludedBusMessCount}
                </span>{' '}
                bus/mess {excludedBusMessCount === 1 ? 'report is' : 'reports are'}{' '}
                view-only on the Complaint Board.
              </>
            )}
          </span>
        </div>
        {onOpenBoard && (
          <button
            type="button"
            onClick={onOpenBoard}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-indigo-700 hover:text-indigo-800 hover:underline whitespace-nowrap"
          >
            <span>View Bus &amp; Mess</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <span className="flex items-start gap-2">
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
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
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      {(tableMissing || missingModerationCols) && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">
              {tableMissing
                ? 'Complaints tables are not set up in Supabase yet'
                : 'Moderation columns are missing on public.complaints'}
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run the SQL setup in your Supabase SQL Editor to enable approve,
              reject, private sensitive flags, and official replies.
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

      {/* Filter Bar */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div
            role="tablist"
            aria-label="Filter complaints by review status"
            className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
          >
            {(
              [
                { value: 'all', label: 'All' },
                { value: 'awaiting_review', label: 'Pending Review' },
                { value: 'approved', label: 'Approved' },
                { value: 'rejected', label: 'Rejected' },
                { value: 'private', label: 'Private & Sensitive' },
              ] as const
            ).map((option) => {
              const active = tab === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(option.value)}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{option.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                      active
                        ? 'bg-slate-100 text-slate-800'
                        : 'bg-slate-200/70 text-slate-600'
                    }`}
                  >
                    {tabCounts[option.value]}
                  </span>
                </button>
              );
            })}
          </div>

          {categories.length > 0 && (
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            >
              <option value="all">All room &amp; other categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          )}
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
              placeholder="Search complaints..."
              aria-label="Search complaints"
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
            <span className="font-mono tabular-nums">
              {filteredItems.length}{' '}
              {filteredItems.length === 1 ? 'complaint' : 'complaints'}
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setTab('all');
                  setCategoryFilter('all');
                  setSearchQuery('');
                }}
                className="cursor-pointer font-medium text-indigo-700 hover:text-indigo-800 hover:underline whitespace-nowrap"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Complaint List */}
      {loading ? (
        <div className="space-y-4" aria-busy="true">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <MessageSquareText
            className="mx-auto h-7 w-7 text-slate-400"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No room or other complaints yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            When students submit room, electrical, plumbing, cleanliness, or
            private sensitive complaints, they will appear here for review.
          </p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            No complaints match the current filters
          </p>
          <button
            type="button"
            onClick={() => {
              setTab('all');
              setCategoryFilter('all');
              setSearchQuery('');
            }}
            className="mt-3 inline-flex min-h-[38px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredItems.map((item) => {
            const busy = actionBusyId === item.id;
            const isRejectOpen = rejectingId === item.id;

            return (
              <article
                key={item.id}
                className={`rounded-xl border bg-white p-6 ${
                  item.isPrivate
                    ? 'border-slate-300'
                    : item.isOverdue
                      ? 'border-rose-200'
                      : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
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
                      <span className="tabular-nums">
                        {formatAge(item.ageHours)}
                      </span>
                      {item.priority === 'urgent' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-amber-800">
                            Urgent
                          </span>
                        </>
                      )}
                      {item.isOverdue && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            Overdue
                          </span>
                        </>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenDetails(item.id)}
                      className="mt-1.5 block cursor-pointer text-left text-base font-semibold text-slate-900 hover:text-indigo-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                    >
                      {item.title}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {renderApprovalBadge(item.approvalState)}
                    <StatusBadge status={item.status} />
                  </div>
                </div>

                <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed text-slate-700">
                  {item.description}
                </p>

                {item.isPrivate && (
                  <p className="mt-3 flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                    <span>
                      Confidential report — visible to authorized staff only.
                      Open details to reply and update status privately.
                    </span>
                  </p>
                )}

                {item.approvalState === 'rejected' && item.rejectionReason && (
                  <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                    <span className="font-semibold">Rejection note: </span>
                    {item.rejectionReason}
                  </p>
                )}

                {/* Inline Rejection Reason Panel */}
                {isRejectOpen && (
                  <div className="mt-4 space-y-2.5 rounded-lg border border-rose-200 bg-rose-50/60 p-4">
                    <label
                      htmlFor={`reject-reason-${item.id}`}
                      className="block text-xs font-medium text-rose-900"
                    >
                      Optional note explaining why this complaint is rejected
                    </label>
                    <input
                      id={`reject-reason-${item.id}`}
                      type="text"
                      maxLength={300}
                      value={rejectReason}
                      onChange={(event) => setRejectReason(event.target.value)}
                      placeholder="e.g., Duplicate report or insufficient details"
                      className="min-h-[38px] w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleConfirmReject(item)}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {busy && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        )}
                        <span>Confirm reject</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRejectingId(null);
                          setRejectReason('');
                        }}
                        className="inline-flex min-h-[36px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Action Row */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {!item.isPrivate && item.approvalState !== 'approved' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApprove(item)}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Approve for board</span>
                      </button>
                    )}

                    {!item.isPrivate && item.approvalState !== 'rejected' && !isRejectOpen && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRejectingId(item.id);
                          setRejectReason(item.rejectionReason ?? '');
                        }}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reject</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenDetails(item.id)}
                    className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
                  >
                    <span>{item.isPrivate ? 'Read & reply' : 'Open details'}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
