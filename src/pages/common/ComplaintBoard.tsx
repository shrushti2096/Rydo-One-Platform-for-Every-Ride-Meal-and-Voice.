import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../../hooks/useAuth';
import {
  formatRoleLabel,
  getComplaintDomain,
  isMissingColumnError,
  isMissingTableError,
  parseStatus,
  type ComplaintDomain,
} from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { ComplaintStatus } from '../../types';

interface ComplaintBoardProps {
  onRaiseComplaint?: () => void;
  onTrackComplaint?: () => void;
  onOpenComplaintDetails?: (complaintId: string) => void;
}

interface PublicReply {
  id: string;
  roleLabel: string;
  message: string;
  createdAt: string;
}

interface PublicComplaint {
  id: string;
  title: string;
  description: string;
  category: string;
  domain: ComplaintDomain;
  priority: string;
  location: string | null;
  status: ComplaintStatus;
  resolutionNote: string | null;
  createdAt: string;
  replies: PublicReply[];
}

interface RawComplaintRow {
  id?: string | number;
  title?: string;
  description?: string;
  category?: string;
  priority?: string;
  location?: string | null;
  status?: string;
  resolution_note?: string | null;
  is_public?: boolean | null;
  approved?: boolean | null;
  created_at?: string;
}

interface RawReplyRow {
  id?: string | number;
  complaint_id?: string | number;
  message?: string;
  responder_role?: string | null;
  created_at?: string;
}

export default function ComplaintBoard({
  onRaiseComplaint,
  onTrackComplaint,
  onOpenComplaintDetails,
}: ComplaintBoardProps) {
  const { user } = useAuth();
  const isWarden = user?.role === 'warden';
  const isMess = user?.role === 'mess';
  const isCoordinator = user?.role === 'coordinator';
  const isAdmin = user?.role === 'admin';

  const [complaints, setComplaints] = useState<PublicComplaint[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [scopeFilter, setScopeFilter] = useState<'all' | ComplaintDomain>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ComplaintStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [hidingId, setHidingId] = useState<string | null>(null);
  const [hideReason, setHideReason] = useState('');
  const [hideBusyId, setHideBusyId] = useState<string | null>(null);

  const loadBoard = useCallback(async (isManualRefresh = false) => {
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
      // Strictly omit names, emails, student IDs, user IDs, and secret tracking codes.
      let complaintRows: RawComplaintRow[] = [];

      const primary = await supabase
        .from('complaints')
        .select(
          'id, title, description, category, priority, location, status, resolution_note, is_public, approved, is_sensitive, created_at'
        )
        .eq('is_public', true)
        .eq('approved', true)
        .eq('is_sensitive', false)
        .order('created_at', { ascending: false });

      if (!primary.error) {
        complaintRows = (primary.data ?? []) as RawComplaintRow[];
      } else if (isMissingTableError(primary.error)) {
        complaintRows = [];
      } else {
        throw new Error(
          primary.error.message || 'Could not load approved public complaints.'
        );
      }

      // Fetch staff replies by role only (never personal names).
      const repliesByComplaint: Record<string, PublicReply[]> = {};
      if (complaintRows.length > 0) {
        const repliesRes = await supabase
          .from('complaint_replies')
          .select('id, complaint_id, message, responder_role, created_at')
          .order('created_at', { ascending: true });

        if (!repliesRes.error && Array.isArray(repliesRes.data)) {
          for (const row of repliesRes.data as RawReplyRow[]) {
            if (row.complaint_id === undefined || !row.message?.trim()) {
              continue;
            }
            const key = String(row.complaint_id);
            if (!repliesByComplaint[key]) {
              repliesByComplaint[key] = [];
            }
            repliesByComplaint[key].push({
              id: String(row.id ?? `${key}-${repliesByComplaint[key].length}`),
              roleLabel: formatRoleLabel(row.responder_role),
              message: row.message.trim(),
              createdAt: row.created_at ?? new Date().toISOString(),
            });
          }
        }
      }

      const mapped: PublicComplaint[] = complaintRows
        .filter((row) => row.title && row.description)
        .map((row, idx) => {
          const id = String(row.id ?? `pub-${idx}`);
          const category = row.category?.trim() || 'General';
          return {
            id,
            title: row.title!.trim(),
            description: row.description!.trim(),
            category,
            domain: getComplaintDomain(category),
            priority: row.priority?.trim() || 'normal',
            location: row.location?.trim() || null,
            status: parseStatus(row.status),
            resolutionNote: row.resolution_note?.trim() || null,
            createdAt: row.created_at ?? new Date().toISOString(),
            replies: repliesByComplaint[id] ?? [],
          };
        });

      setComplaints(mapped);
      setLastUpdated(new Date());
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load the public complaint board.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadBoard(false);
  }, [loadBoard]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('public-complaint-board-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'complaints' },
        () => {
          void loadBoard(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'complaint_replies' },
        () => {
          void loadBoard(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadBoard]);

  const domainCounts = useMemo(() => {
    const counts = {
      all: complaints.length,
      room_other: 0,
      bus: 0,
      mess: 0,
    };
    for (const c of complaints) {
      counts[c.domain] += 1;
    }
    return counts;
  }, [complaints]);

  const categories = useMemo(() => {
    const unique = new Set<string>();
    for (const c of complaints) unique.add(c.category);
    return Array.from(unique).sort();
  }, [complaints]);

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return complaints.filter((item) => {
      if (scopeFilter !== 'all' && item.domain !== scopeFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) {
        return false;
      }
      if (q) {
        const matchesTitle = item.title.toLowerCase().includes(q);
        const matchesDesc = item.description.toLowerCase().includes(q);
        const matchesLoc = item.location?.toLowerCase().includes(q) ?? false;
        const matchesCat = item.category.toLowerCase().includes(q);
        if (!matchesTitle && !matchesDesc && !matchesLoc && !matchesCat) {
          return false;
        }
      }
      return true;
    });
  }, [complaints, scopeFilter, statusFilter, categoryFilter, searchQuery]);

  const hasActiveFilters =
    scopeFilter !== 'all' ||
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    searchQuery.trim().length > 0;

  function resetFilters() {
    setScopeFilter('all');
    setStatusFilter('all');
    setCategoryFilter('all');
    setSearchQuery('');
  }

  async function handleConfirmHide(item: PublicComplaint) {
    if (!isAdmin) return;
    setHideBusyId(item.id);
    setError(null);
    setNotice(null);

    const reason =
      hideReason.trim() || 'Hidden by admin for violating community guidelines.';
    const nowIso = new Date().toISOString();

    try {
      const { error: updateErr } = await supabase
        .from('complaints')
        .update({
          is_public: false,
          approved: false,
          rejection_reason: reason,
          updated_at: nowIso,
        })
        .eq('id', item.id)
        .eq('is_sensitive', false);

      if (updateErr) {
        if (isMissingColumnError(updateErr)) {
          const retry = await supabase
            .from('complaints')
            .update({
              is_public: false,
              approved: false,
              updated_at: nowIso,
            })
            .eq('id', item.id);
          if (retry.error) {
            throw new Error(
              retry.error.message ||
                'Run 009_admin_hide_complaints.sql in Supabase SQL Editor to let admins hide abusive posts.'
            );
          }
        } else {
          throw new Error(
            updateErr.message ||
              'Could not hide this post. Make sure 009_admin_hide_complaints.sql has been run in Supabase.'
          );
        }
      }

      setComplaints((prev) => prev.filter((c) => c.id !== item.id));
      setHidingId(null);
      setHideReason('');
      setNotice(`Hidden "${item.title}" from the public Complaint Board.`);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not hide this post from the Complaint Board.'
      );
    } finally {
      setHideBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Community Board
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            Anonymous Public Updates
            {lastUpdated && (
              <>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono tabular-nums">
                  Updated {lastUpdated.toLocaleTimeString()}
                </span>
              </>
            )}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Complaint Board
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Read approved public hostel complaints and official staff replies.
            No student or staff names are ever shown.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadBoard(true)}
          disabled={loading || refreshing}
          className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700"
          aria-hidden="true"
        />
        <span>
          Only approved public complaints appear here—including room, bus, and
          mess issues. All personal names, emails, student IDs, and secret
          tracking codes are hidden.
          {isWarden && (
            <>
              {' '}
              Bus and mess complaints are <span className="font-semibold text-slate-900">view only</span> for the warden.
            </>
          )}
          {isAdmin && (
            <>
              {' '}
              As an <span className="font-semibold text-slate-900">Admin</span>, you can hide abusive posts from the public board.
            </>
          )}
        </span>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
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
          className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        {(isWarden || isMess || isCoordinator) && (
          <div
            role="tablist"
            aria-label="Filter complaints by area"
            className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
          >
            {(
              isWarden
                ? ([
                    { value: 'all', label: 'All Approved' },
                    { value: 'room_other', label: 'Room & Other' },
                    { value: 'bus', label: 'Bus (View only)' },
                    { value: 'mess', label: 'Mess (View only)' },
                  ] as const)
                : isCoordinator
                  ? ([
                      { value: 'all', label: 'All Approved' },
                      { value: 'bus', label: 'Bus' },
                      { value: 'room_other', label: 'Room & Other' },
                      { value: 'mess', label: 'Mess' },
                    ] as const)
                  : ([
                      { value: 'all', label: 'All Approved' },
                      { value: 'mess', label: 'Mess' },
                      { value: 'room_other', label: 'Room & Other' },
                      { value: 'bus', label: 'Bus' },
                    ] as const)
            ).map((option) => {
              const active = scopeFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setScopeFilter(option.value)}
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
                    {domainCounts[option.value]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div
            role="tablist"
            aria-label="Filter complaints by status"
            className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1"
          >
            {(
              [
                { value: 'all', label: 'All' },
                { value: 'pending', label: 'Pending' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'resolved', label: 'Resolved' },
                { value: 'escalated', label: 'Escalated' },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatusFilter(tab.value)}
                  className={`min-h-[36px] cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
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
              <option value="all">All categories</option>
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
              placeholder="Search public complaints..."
              aria-label="Search public complaints"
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
              {filteredComplaints.length}{' '}
              {filteredComplaints.length === 1 ? 'post' : 'posts'}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="cursor-pointer font-medium text-indigo-700 hover:text-indigo-800 hover:underline whitespace-nowrap shrink-0"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : complaints.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <MessageSquare
            className="mx-auto h-7 w-7 text-slate-400"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No approved public complaints yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Once coordinators or wardens approve complaints for public viewing,
            they will appear here anonymously with official role-only replies.
          </p>
          {(onRaiseComplaint || onTrackComplaint) && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              {onRaiseComplaint && (
                <button
                  type="button"
                  onClick={onRaiseComplaint}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <span>Raise anonymous complaint</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              {onTrackComplaint && (
                <button
                  type="button"
                  onClick={onTrackComplaint}
                  className="inline-flex min-h-[40px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  Track with secret code
                </button>
              )}
            </div>
          )}
        </div>
      ) : filteredComplaints.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
          <p className="text-sm font-medium text-slate-900">
            No complaints match your filters
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-3 inline-flex min-h-[38px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredComplaints.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-slate-200 bg-white p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">Anonymous</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.category}</span>
                    {item.location && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.location}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(item.createdAt).toLocaleDateString()}
                    </span>
                  </p>
                  <h2 className="mt-1.5 text-base font-semibold text-slate-900">
                    {item.title}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isWarden && item.domain !== 'room_other' && (
                    <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      <Eye className="h-3 w-3 text-slate-500" aria-hidden="true" />
                      View only
                    </span>
                  )}
                  <StatusBadge status={item.status} />
                </div>
              </div>

              <p className="mt-2.5 text-sm leading-relaxed text-slate-700">
                {item.description}
              </p>

              {isAdmin && hidingId === item.id && (
                <div className="mt-4 space-y-2.5 rounded-lg border border-rose-200 bg-rose-50/70 p-4">
                  <label
                    htmlFor={`admin-hide-reason-${item.id}`}
                    className="block text-xs font-medium text-rose-900"
                  >
                    Hide this post from the public board (optional reason)
                  </label>
                  <input
                    id={`admin-hide-reason-${item.id}`}
                    type="text"
                    maxLength={300}
                    value={hideReason}
                    onChange={(event) => setHideReason(event.target.value)}
                    placeholder="e.g., Abusive language or personal attack"
                    className="min-h-[38px] w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={hideBusyId === item.id}
                      onClick={() => void handleConfirmHide(item)}
                      className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {hideBusyId === item.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Confirm hide</span>
                    </button>
                    <button
                      type="button"
                      disabled={hideBusyId === item.id}
                      onClick={() => {
                        setHidingId(null);
                        setHideReason('');
                      }}
                      className="inline-flex min-h-[36px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {((((isWarden && item.domain === 'room_other') ||
                (isMess && item.domain === 'mess') ||
                (isCoordinator && item.domain === 'bus')) &&
                onOpenComplaintDetails) ||
                (isAdmin && hidingId !== item.id)) && (
                <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
                  {isAdmin && hidingId !== item.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setHidingId(item.id);
                        setHideReason('');
                      }}
                      className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 whitespace-nowrap"
                    >
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Hide from board</span>
                    </button>
                  )}
                  {((isWarden && item.domain === 'room_other') ||
                    (isMess && item.domain === 'mess') ||
                    (isCoordinator && item.domain === 'bus')) &&
                    onOpenComplaintDetails && (
                      <button
                        type="button"
                        onClick={() => onOpenComplaintDetails(item.id)}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
                      >
                        <span>Open details &amp; reply</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                </div>
              )}

              {(item.resolutionNote || item.replies.length > 0) && (
                <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                  <p className="text-xs font-semibold text-slate-500">
                    Official replies
                  </p>

                  {item.resolutionNote && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
                      <p className="text-xs font-semibold text-slate-700">
                        Hostel Staff
                      </p>
                      <p className="mt-1 text-slate-800">{item.resolutionNote}</p>
                    </div>
                  )}

                  {item.replies.map((reply) => (
                    <div
                      key={reply.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-700">
                          {reply.roleLabel}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {new Date(reply.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-800">{reply.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
