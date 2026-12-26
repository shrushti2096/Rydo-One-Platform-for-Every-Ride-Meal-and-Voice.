import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';
import {
  STATUS_LABELS,
  VALID_COMPLAINT_STATUSES,
  computeAgeHours,
  computeIsOverdue,
  formatAge,
  formatRoleLabel,
  getApprovalState,
  getComplaintDomain,
  getDomainLabel,
  isMissingColumnError,
  isMissingTableError,
  parsePriority,
  parseStatus,
  type ApprovalState,
  type ComplaintDomain,
  type ComplaintPriority,
} from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { ComplaintStatus } from '../../types';

interface WardenComplaintDetailsProps {
  complaintId: string;
  onBack: () => void;
  onOpenBoard?: () => void;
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

interface RawReplyRow {
  id?: string | number;
  complaint_id?: string | number;
  responder_role?: string | null;
  message?: string | null;
  created_at?: string | null;
}

interface ComplaintDetail {
  id: string;
  title: string;
  description: string;
  category: string;
  domain: ComplaintDomain;
  priority: ComplaintPriority;
  location: string | null;
  status: ComplaintStatus;
  resolutionNote: string | null;
  approvalState: ApprovalState;
  isPrivate: boolean;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  ageHours: number;
  isOverdue: boolean;
}

interface ReplyItem {
  id: string;
  roleLabel: string;
  message: string;
  createdAt: string;
}

export default function WardenComplaintDetails({
  complaintId,
  onBack,
  onOpenBoard,
}: WardenComplaintDetailsProps) {
  const [complaint, setComplaint] = useState<ComplaintDetail | null>(null);
  const [replies, setReplies] = useState<ReplyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [selectedStatus, setSelectedStatus] = useState<ComplaintStatus>('pending');
  const [savingStatus, setSavingStatus] = useState(false);
  const [moderating, setModerating] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const [replyText, setReplyText] = useState('');
  const [syncSummaryNote, setSyncSummaryNote] = useState(true);
  const [sendingReply, setSendingReply] = useState(false);

  const loadDetails = useCallback(
    async (isManualRefresh = false) => {
      if (!isSupabaseConfigured) {
        setError(
          'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
        );
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (!complaintId) {
        setError('No complaint selected.');
        setLoading(false);
        return;
      }

      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        let row: RawComplaintRow | null = null;

        // Strictly omit student names, emails, student IDs, and secret tracking codes.
        const fullRes = await supabase
          .from('complaints')
          .select(
            'id, title, description, category, priority, location, status, resolution_note, is_public, approved, is_sensitive, rejection_reason, created_at, updated_at'
          )
          .eq('id', complaintId)
          .maybeSingle();

        if (!fullRes.error) {
          row = fullRes.data as RawComplaintRow | null;
        } else if (isMissingTableError(fullRes.error)) {
          setComplaint(null);
          setReplies([]);
          setError('The public.complaints table has not been created in Supabase yet.');
          return;
        } else if (isMissingColumnError(fullRes.error)) {
          const fallbackRes = await supabase
            .from('complaints')
            .select(
              'id, title, description, category, priority, location, status, resolution_note, is_public, approved, created_at, updated_at'
            )
            .eq('id', complaintId)
            .maybeSingle();

          if (!fallbackRes.error) {
            row = fallbackRes.data as RawComplaintRow | null;
          } else if (isMissingColumnError(fallbackRes.error)) {
            const basicRes = await supabase
              .from('complaints')
              .select(
                'id, title, description, category, priority, location, status, resolution_note, created_at, updated_at'
              )
              .eq('id', complaintId)
              .maybeSingle();

            if (basicRes.error) {
              throw new Error(basicRes.error.message || 'Could not load complaint.');
            }
            row = basicRes.data as RawComplaintRow | null;
          } else {
            throw new Error(
              fallbackRes.error.message || 'Could not load complaint.'
            );
          }
        } else {
          throw new Error(fullRes.error.message || 'Could not load complaint.');
        }

        if (!row) {
          setComplaint(null);
          setReplies([]);
          return;
        }

        const category = row.category?.trim() || 'General';
        const status = parseStatus(row.status);
        const priority = parsePriority(row.priority);
        const createdAt = row.created_at ?? new Date().toISOString();
        const ageHours = computeAgeHours(createdAt);
        const approvalState = getApprovalState({
          is_public: row.is_public,
          is_sensitive: row.is_sensitive,
          approved: row.approved,
          category,
        });

        setComplaint({
          id: String(row.id ?? complaintId),
          title: row.title?.trim() || 'Untitled complaint',
          description: row.description?.trim() || '',
          category,
          domain: getComplaintDomain(category),
          priority,
          location: row.location?.trim() || null,
          status,
          resolutionNote: row.resolution_note?.trim() || null,
          approvalState,
          isPrivate: approvalState === 'private',
          rejectionReason: row.rejection_reason?.trim() || null,
          createdAt,
          updatedAt: row.updated_at ?? createdAt,
          ageHours,
          isOverdue: computeIsOverdue(status, priority, ageHours),
        });
        setSelectedStatus(status);
        setRejectReason(row.rejection_reason?.trim() || '');

        // Load official role-only replies.
        const repliesRes = await supabase
          .from('complaint_replies')
          .select('id, complaint_id, responder_role, message, created_at')
          .eq('complaint_id', complaintId)
          .order('created_at', { ascending: true });

        if (!repliesRes.error && Array.isArray(repliesRes.data)) {
          setReplies(
            (repliesRes.data as RawReplyRow[])
              .filter((r) => Boolean(r.message?.trim()))
              .map((r, idx) => ({
                id: String(r.id ?? `reply-${idx}`),
                roleLabel: formatRoleLabel(r.responder_role),
                message: r.message!.trim(),
                createdAt: r.created_at ?? new Date().toISOString(),
              }))
          );
        } else {
          setReplies([]);
        }
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : 'Could not load complaint details.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [complaintId]
  );

  useEffect(() => {
    void loadDetails(false);
  }, [loadDetails]);

  useEffect(() => {
    if (!isSupabaseConfigured || !complaintId) return;

    const channel = supabase
      .channel(`warden-complaint-${complaintId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'complaints',
          filter: `id=eq.${complaintId}`,
        },
        () => {
          void loadDetails(true);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'complaint_replies',
          filter: `complaint_id=eq.${complaintId}`,
        },
        () => {
          void loadDetails(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [complaintId, loadDetails]);

  async function handleSaveStatus() {
    if (!complaint || complaint.domain !== 'room_other') return;
    setSavingStatus(true);
    setError(null);
    setFeedback(null);

    const nowIso = new Date().toISOString();

    try {
      const { error: updateErr } = await supabase
        .from('complaints')
        .update({
          status: selectedStatus,
          updated_at: nowIso,
        })
        .eq('id', complaint.id);

      if (updateErr) {
        throw new Error(updateErr.message || 'Could not update status.');
      }

      setComplaint((prev) =>
        prev
          ? {
              ...prev,
              status: selectedStatus,
              updatedAt: nowIso,
              isOverdue: computeIsOverdue(
                selectedStatus,
                prev.priority,
                prev.ageHours
              ),
            }
          : prev
      );
      setFeedback(`Status updated to ${STATUS_LABELS[selectedStatus]}.`);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not update status.'
      );
    } finally {
      setSavingStatus(false);
    }
  }

  async function handleApprove() {
    if (!complaint || complaint.domain !== 'room_other' || complaint.isPrivate) {
      return;
    }
    setModerating(true);
    setError(null);
    setFeedback(null);

    const nowIso = new Date().toISOString();

    try {
      const { error: updateErr } = await supabase
        .from('complaints')
        .update({
          approved: true,
          is_public: true,
          rejection_reason: null,
          updated_at: nowIso,
        })
        .eq('id', complaint.id);

      if (updateErr) {
        if (isMissingColumnError(updateErr)) {
          const retry = await supabase
            .from('complaints')
            .update({ approved: true, is_public: true, updated_at: nowIso })
            .eq('id', complaint.id);
          if (retry.error) {
            throw new Error(
              'Add approved and is_public columns to public.complaints to approve.'
            );
          }
        } else {
          throw new Error(updateErr.message || 'Could not approve complaint.');
        }
      }

      setComplaint((prev) =>
        prev
          ? {
              ...prev,
              approvalState: 'approved',
              rejectionReason: null,
              updatedAt: nowIso,
            }
          : prev
      );
      setRejectOpen(false);
      setFeedback('Approved for the anonymous Complaint Board.');
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not approve complaint.'
      );
    } finally {
      setModerating(false);
    }
  }

  async function handleConfirmReject() {
    if (!complaint || complaint.domain !== 'room_other') return;
    setModerating(true);
    setError(null);
    setFeedback(null);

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
        .eq('id', complaint.id);

      if (updateErr) {
        if (isMissingColumnError(updateErr)) {
          const retryPayload: Record<string, unknown> = {
            approved: false,
            is_public: false,
            updated_at: nowIso,
          };
          if (reason) retryPayload.resolution_note = reason;
          const retry = await supabase
            .from('complaints')
            .update(retryPayload)
            .eq('id', complaint.id);
          if (retry.error) {
            throw new Error(
              'Add approved and is_public columns to public.complaints to reject.'
            );
          }
        } else {
          throw new Error(updateErr.message || 'Could not reject complaint.');
        }
      }

      setComplaint((prev) =>
        prev
          ? {
              ...prev,
              approvalState: 'rejected',
              rejectionReason: reason || prev.rejectionReason,
              resolutionNote: reason || prev.resolutionNote,
              updatedAt: nowIso,
            }
          : prev
      );
      setRejectOpen(false);
      setFeedback('Complaint rejected and kept off the public board.');
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not reject complaint.'
      );
    } finally {
      setModerating(false);
    }
  }

  async function handleSendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!complaint || complaint.domain !== 'room_other') return;

    const trimmed = replyText.trim();
    if (!trimmed) {
      setError('Please enter a reply message before sending.');
      return;
    }

    setSendingReply(true);
    setError(null);
    setFeedback(null);

    const nowIso = new Date().toISOString();
    let savedToRepliesTable = false;
    let savedToSummaryNote = false;

    try {
      // Strictly store responder_role only — never personal warden name/email.
      const insertRes = await supabase
        .from('complaint_replies')
        .insert({
          complaint_id: complaint.id,
          responder_role: 'warden',
          message: trimmed,
        })
        .select('id, responder_role, message, created_at')
        .maybeSingle();

      if (!insertRes.error) {
        savedToRepliesTable = true;
        const created = insertRes.data as RawReplyRow | null;
        setReplies((prev) => [
          ...prev,
          {
            id: String(created?.id ?? `local-${Date.now()}`),
            roleLabel: formatRoleLabel(created?.responder_role ?? 'warden'),
            message: created?.message?.trim() || trimmed,
            createdAt: created?.created_at ?? nowIso,
          },
        ]);
      } else if (!isMissingTableError(insertRes.error)) {
        throw new Error(insertRes.error.message || 'Could not post reply.');
      }

      if (syncSummaryNote || !savedToRepliesTable) {
        const noteRes = await supabase
          .from('complaints')
          .update({
            resolution_note: trimmed,
            updated_at: nowIso,
          })
          .eq('id', complaint.id);

        if (noteRes.error && !savedToRepliesTable) {
          throw new Error(
            noteRes.error.message || 'Could not save reply to the complaint.'
          );
        }
        if (!noteRes.error) {
          savedToSummaryNote = true;
          setComplaint((prev) =>
            prev
              ? {
                  ...prev,
                  resolutionNote: trimmed,
                  updatedAt: nowIso,
                }
              : prev
          );
        }
      }

      setReplyText('');
      if (savedToRepliesTable) {
        setFeedback('Official reply posted as Warden.');
      } else if (savedToSummaryNote) {
        setFeedback(
          'Reply saved to the complaint summary note (create complaint_replies for full threads).'
        );
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not post reply.'
      );
    } finally {
      setSendingReply(false);
    }
  }

  const isViewOnly = complaint ? complaint.domain !== 'room_other' : false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Complaints</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDetails(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
          {onOpenBoard && (
            <button
              type="button"
              onClick={onOpenBoard}
              className="inline-flex min-h-[38px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              Complaint Board
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
            aria-hidden="true"
          />
          <span>{feedback}</span>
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

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white" />
          <div className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white" />
        </div>
      ) : !complaint ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <MessageSquare className="mx-auto h-7 w-7 text-slate-400" aria-hidden="true" />
          <h1 className="mt-3 text-base font-semibold text-slate-900">
            Complaint not found
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            This complaint may have been removed or is not available right now.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="mt-4 inline-flex min-h-[40px] cursor-pointer items-center rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            Return to Complaints
          </button>
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Main Details + Reply Thread */}
          <div className="space-y-6 lg:col-span-8">
            <article className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-indigo-700">
                      {getDomainLabel(complaint.domain)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{complaint.category}</span>
                    {complaint.location && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{complaint.location}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {formatAge(complaint.ageHours)}
                    </span>
                  </div>
                  <h1 className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900">
                    {complaint.title}
                  </h1>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {complaint.isPrivate && (
                    <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">
                      <Lock className="h-3 w-3 text-slate-600" aria-hidden="true" />
                      Private · Sensitive
                    </span>
                  )}
                  <StatusBadge status={complaint.status} />
                </div>
              </div>

              {isViewOnly && (
                <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                  <Eye
                    className="mt-0.5 h-4 w-4 shrink-0 text-slate-500"
                    aria-hidden="true"
                  />
                  <span>
                    This complaint belongs to{' '}
                    <span className="font-semibold text-slate-900">
                      {getDomainLabel(complaint.domain)}
                    </span>{' '}
                    and is view-only for the warden.
                  </span>
                </div>
              )}

              {complaint.isOverdue && (
                <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                  <span>
                    This complaint has passed its response window (
                    {complaint.priority === 'urgent' ? '24h urgent' : '72h normal'}).
                  </span>
                </div>
              )}

              <div className="mt-5 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Anonymous Report Details
                </p>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
                  {complaint.description}
                </p>
              </div>

              <dl className="mt-6 grid gap-4 border-t border-slate-200 pt-4 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-slate-500">Priority</dt>
                  <dd className="mt-0.5 font-semibold capitalize text-slate-900">
                    {complaint.priority}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Submitted</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                    {new Date(complaint.createdAt).toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Last updated</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                    {new Date(complaint.updatedAt).toLocaleString()}
                  </dd>
                </div>
              </dl>
            </article>

            {/* Official Replies Thread */}
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Official Replies
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Replies are attributed to your role only (Warden), never
                    your personal name.
                  </p>
                </div>
                <span className="text-xs font-medium text-slate-500 tabular-nums">
                  {replies.length + (complaint.resolutionNote && replies.length === 0 ? 1 : 0)}{' '}
                  {replies.length === 1 ? 'reply' : 'replies'}
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {complaint.resolutionNote && (
                  <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 px-4 py-3 text-sm">
                    <p className="text-xs font-semibold text-indigo-900">
                      Current Summary Note
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-slate-800">
                      {complaint.resolutionNote}
                    </p>
                  </div>
                )}

                {replies.length === 0 && !complaint.resolutionNote ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No official replies yet.
                  </p>
                ) : (
                  replies.map((reply) => (
                    <div
                      key={reply.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-800">
                          {reply.roleLabel}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {new Date(reply.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-slate-800">
                        {reply.message}
                      </p>
                    </div>
                  ))
                )}
              </div>

              {!isViewOnly && (
                <form
                  onSubmit={handleSendReply}
                  className="mt-5 space-y-3 border-t border-slate-200 pt-5"
                >
                  <label
                    htmlFor="warden-reply-input"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Post an official reply
                  </label>
                  <textarea
                    id="warden-reply-input"
                    rows={4}
                    maxLength={1200}
                    disabled={sendingReply}
                    value={replyText}
                    onChange={(event) => {
                      setReplyText(event.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Write an update or resolution message as Warden..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={syncSummaryNote}
                        onChange={(event) => setSyncSummaryNote(event.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
                      />
                      <span>Also update complaint summary note</span>
                    </label>

                    <button
                      type="submit"
                      disabled={sendingReply || !replyText.trim()}
                      className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap"
                    >
                      {sendingReply ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Sending...</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" aria-hidden="true" />
                          <span>Send reply</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </section>
          </div>

          {/* Right Sidebar: Status & Visibility Controls */}
          <aside className="space-y-6 lg:col-span-4">
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Status
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                {isViewOnly
                  ? 'Managed by the respective department.'
                  : 'Update progress for this complaint.'}
              </p>

              {isViewOnly ? (
                <div className="mt-4">
                  <StatusBadge status={complaint.status} />
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  <label htmlFor="status-select" className="sr-only">
                    Complaint status
                  </label>
                  <select
                    id="status-select"
                    value={selectedStatus}
                    disabled={savingStatus}
                    onChange={(event) =>
                      setSelectedStatus(event.target.value as ComplaintStatus)
                    }
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
                  >
                    {VALID_COMPLAINT_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {STATUS_LABELS[status]}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={savingStatus || selectedStatus === complaint.status}
                    onClick={() => void handleSaveStatus()}
                    className="flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                  >
                    {savingStatus && (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    )}
                    <span>
                      {selectedStatus === complaint.status
                        ? 'Status saved'
                        : 'Save status'}
                    </span>
                  </button>
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Board Visibility
              </h2>

              <div className="mt-3 text-xs text-slate-700">
                {complaint.isPrivate ? (
                  <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                    <span>
                      This report is private and sensitive. It stays hidden from
                      the public Complaint Board.
                    </span>
                  </p>
                ) : complaint.approvalState === 'approved' ? (
                  <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                    <span>
                      Approved and visible anonymously on the public Complaint
                      Board.
                    </span>
                  </p>
                ) : complaint.approvalState === 'rejected' ? (
                  <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-900">
                    <p className="flex items-start gap-2 font-medium">
                      <XCircle
                        className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                        aria-hidden="true"
                      />
                      <span>Rejected — not shown on the public board.</span>
                    </p>
                    {complaint.rejectionReason && (
                      <p className="text-xs text-rose-800">
                        Reason: {complaint.rejectionReason}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                    Awaiting warden review before appearing on the public
                    Complaint Board.
                  </p>
                )}
              </div>

              {!isViewOnly && !complaint.isPrivate && (
                <div className="mt-4 space-y-2.5">
                  {complaint.approvalState !== 'approved' && (
                    <button
                      type="button"
                      disabled={moderating}
                      onClick={() => void handleApprove()}
                      className="flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {moderating ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>Approve for public board</span>
                    </button>
                  )}

                  {complaint.approvalState !== 'rejected' && !rejectOpen && (
                    <button
                      type="button"
                      disabled={moderating}
                      onClick={() => setRejectOpen(true)}
                      className="flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      <span>Reject complaint</span>
                    </button>
                  )}

                  {rejectOpen && (
                    <div className="space-y-2.5 rounded-lg border border-rose-200 bg-rose-50/70 p-3">
                      <label
                        htmlFor="detail-reject-reason"
                        className="block text-xs font-medium text-rose-900"
                      >
                        Rejection reason (optional)
                      </label>
                      <input
                        id="detail-reject-reason"
                        type="text"
                        maxLength={300}
                        value={rejectReason}
                        onChange={(event) => setRejectReason(event.target.value)}
                        placeholder="Reason for rejecting..."
                        className="min-h-[38px] w-full rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={moderating}
                          onClick={() => void handleConfirmReject()}
                          className="inline-flex min-h-[36px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                        >
                          {moderating && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          )}
                          <span>Confirm</span>
                        </button>
                        <button
                          type="button"
                          disabled={moderating}
                          onClick={() => setRejectOpen(false)}
                          className="inline-flex min-h-[36px] cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
