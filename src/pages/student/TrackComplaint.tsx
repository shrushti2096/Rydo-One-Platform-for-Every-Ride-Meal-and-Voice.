import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Globe,
  Loader2,
  Lock,
  Search,
  XCircle,
} from 'lucide-react';
import { StatusBadge } from '../../components/StatusBadge';
import { formatRoleLabel, parseStatus } from '../../lib/complaints';
import { supabaseConfig } from '../../lib/supabase';
import type { ComplaintStatus } from '../../types';

interface TrackComplaintProps {
  initialCode?: string;
  onRaiseComplaint?: () => void;
}

interface TrackedComplaint {
  title: string;
  description: string;
  category: string;
  priority: string;
  location: string | null;
  status: ComplaintStatus;
  resolution_note: string | null;
  is_public: boolean | null;
  approved: boolean | null;
  is_sensitive: boolean | null;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface TrackedReply {
  id: string;
  responder_role: string;
  message: string;
  created_at: string;
}

function getTimelineSteps(status: ComplaintStatus) {
  if (status === 'escalated') {
    return [
      { key: 'pending', label: 'Submitted', state: 'done' as const },
      { key: 'in_progress', label: 'Under review', state: 'done' as const },
      { key: 'escalated', label: 'Escalated to warden', state: 'current' as const },
    ];
  }
  return [
    {
      key: 'pending',
      label: 'Submitted',
      state: status === 'pending' ? ('current' as const) : ('done' as const),
    },
    {
      key: 'in_progress',
      label: 'In progress',
      state:
        status === 'in_progress'
          ? ('current' as const)
          : status === 'resolved'
            ? ('done' as const)
            : ('upcoming' as const),
    },
    {
      key: 'resolved',
      label: 'Resolved',
      state: status === 'resolved' ? ('done' as const) : ('upcoming' as const),
    },
  ];
}

export default function TrackComplaint({
  initialCode = '',
  onRaiseComplaint,
}: TrackComplaintProps) {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchedCode, setSearchedCode] = useState<string | null>(null);
  const [result, setResult] = useState<TrackedComplaint | null>(null);
  const [replies, setReplies] = useState<TrackedReply[]>([]);

  const performLookup = useCallback(async (rawCode: string) => {
    const normalized = rawCode.trim().toUpperCase();
    setError(null);
    setResult(null);
    setReplies([]);

    if (!normalized) {
      setError('Please enter your secret tracking code.');
      return;
    }

    const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
    const anonKey = supabaseConfig.anonKey;

    if (!baseUrl || !anonKey) {
      setError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    setSearching(true);
    setSearchedCode(normalized);

    try {
      // Strictly anonymous lookup: sends ONLY the public apikey
      // (NEVER the student's session JWT or any Authorization header).
      // Matches live track-complaint CORS (apikey, content-type, x-client-info) with Verify JWT OFF.
      const response = await fetch(`${baseUrl}/functions/v1/track-complaint`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
        },
        body: JSON.stringify({ tracking_code: normalized }),
      });

      const rawText = await response.text();
      let body: Record<string, unknown> | null = null;
      try {
        body = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
      } catch {
        body = null;
      }

      const serverMsg =
        (typeof body?.error === 'string' && body.error.trim()) ||
        (typeof body?.message === 'string' && body.message.trim()) ||
        (typeof body?.hint === 'string' && body.hint.trim()) ||
        '';

      if (response.status === 404) {
        if (/function/i.test(serverMsg)) {
          setError(
            'The track-complaint Edge Function is not deployed yet. Deploy it to Supabase with --no-verify-jwt.'
          );
        } else {
          setResult(null);
          setReplies([]);
        }
        return;
      }

      const rawComplaint = (
        body?.complaint && typeof body.complaint === 'object'
          ? body.complaint
          : body?.data && typeof body.data === 'object'
            ? body.data
            : body?.title
              ? body
              : null
      ) as TrackedComplaint | null;

      if (!response.ok || !rawComplaint) {
        setError(
          serverMsg ||
            `Could not look up that complaint (HTTP ${response.status}).`
        );
        return;
      }

      const rawReplies = Array.isArray(body?.replies)
        ? (body.replies as TrackedReply[])
        : [];

      setResult({
        ...rawComplaint,
        status: parseStatus(rawComplaint.status),
      });
      setReplies(rawReplies);
    } catch {
      setError(
        'Unable to reach the track-complaint Edge Function. Make sure it is deployed, CORS allows Authorization/apikey, and check your connection.'
      );
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode && initialCode.trim()) {
      setCodeInput(initialCode.trim().toUpperCase());
      void performLookup(initialCode);
    }
  }, [initialCode, performLookup]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void performLookup(codeInput);
  }

  function renderVisibilityBanner(item: TrackedComplaint) {
    if (item.is_sensitive) {
      return (
        <div className="flex items-start gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" aria-hidden="true" />
          <span>
            <span className="font-semibold">Private &amp; Sensitive</span> — visible
            only to the Warden and to you with this secret code.
          </span>
        </div>
      );
    }
    if (item.approved === true && item.is_public) {
      return (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>
            <span className="font-semibold">Approved for public board</span> — shown
            anonymously on the Complaint Board.
          </span>
        </div>
      );
    }
    if (item.approved === false) {
      return (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
          <span>
            <span className="font-semibold">Not approved for public board.</span>
            {item.rejection_reason ? ` Reason: ${item.rejection_reason}` : ''}
          </span>
        </div>
      );
    }
    return (
      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
        <span>
          <span className="font-semibold">Awaiting approval</span> — this complaint
          will stay off the public board until reviewed.
        </span>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="flex flex-col gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Student Portal
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            Private Lookup
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Track Complaint
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Enter your secret tracking code to privately check status and
            official replies via Edge Function.
          </p>
        </div>

        {onRaiseComplaint && (
          <button
            type="button"
            onClick={onRaiseComplaint}
            className="inline-flex cursor-pointer items-center gap-1 self-start text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline whitespace-nowrap shrink-0 sm:self-auto"
          >
            <span>Raise new</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </header>

      {/* Lookup Form */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div className="space-y-1.5">
          <label
            htmlFor="tracking-code-input"
            className="block text-sm font-medium text-slate-800"
          >
            Secret tracking code
          </label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="tracking-code-input"
              type="text"
              value={codeInput}
              disabled={searching}
              onChange={(event) => {
                setCodeInput(event.target.value.toUpperCase());
                if (error) setError(null);
              }}
              placeholder="SH-XXXX-XXXX-XXXX"
              className="min-h-[44px] flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm tracking-wider uppercase tabular-nums text-slate-900 placeholder:font-sans placeholder:tracking-normal placeholder:normal-case placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
            />
            <button
              type="submit"
              disabled={searching}
              className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap shrink-0"
            >
              {searching ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Checking...</span>
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <span>Check status</span>
                </>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{error}</span>
          </div>
        )}
      </form>

      {/* Result */}
      {result ? (
        <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="min-w-0">
              <p className="font-mono text-xs font-semibold tabular-nums text-indigo-700">
                {searchedCode}
              </p>
              <h2 className="mt-1 text-lg font-semibold text-slate-900">
                {result.title}
              </h2>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                <span>{result.category}</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{result.priority} priority</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {new Date(result.created_at).toLocaleDateString()}
                </span>
              </p>
            </div>
            <StatusBadge status={result.status} />
          </div>

          {renderVisibilityBanner(result)}

          {/* Status Timeline */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500">Progress</p>
            <ol className="grid gap-3 sm:grid-cols-3">
              {getTimelineSteps(result.status).map((step) => {
                const isDone = step.state === 'done';
                const isCurrent = step.state === 'current';
                const isEscalated = step.key === 'escalated';

                return (
                  <li
                    key={step.key}
                    className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-xs font-medium ${
                      isEscalated
                        ? 'border-rose-200 bg-rose-50 text-rose-800'
                        : isCurrent
                          ? 'border-indigo-200 bg-indigo-50 text-indigo-900'
                          : isDone
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    {isEscalated ? (
                      <AlertTriangle
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                    ) : isDone ? (
                      <CheckCircle2
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{step.label}</span>
                  </li>
                );
              })}
            </ol>
          </div>

          <div className="space-y-3 border-t border-slate-200 pt-4 text-sm">
            {result.location && (
              <div>
                <p className="text-xs font-medium text-slate-500">Area</p>
                <p className="mt-0.5 text-slate-800">{result.location}</p>
              </div>
            )}
            <div>
              <p className="text-xs font-medium text-slate-500">Description</p>
              <p className="mt-0.5 whitespace-pre-wrap leading-relaxed text-slate-800">
                {result.description}
              </p>
            </div>
          </div>

          {/* Official Replies & Summary Note */}
          {(result.resolution_note || replies.length > 0) && (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <p className="text-xs font-semibold text-slate-600">
                Official replies
              </p>

              {result.resolution_note && (
                <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-4 text-sm">
                  <p className="text-xs font-semibold text-indigo-900">
                    Summary note
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-slate-800">
                    {result.resolution_note}
                  </p>
                </div>
              )}

              {replies.map((reply) => (
                <div
                  key={reply.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800">
                      {formatRoleLabel(reply.responder_role)}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {new Date(reply.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-slate-800">
                    {reply.message}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        searchedCode &&
        !searching &&
        !error && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
            <Search
              className="mx-auto h-6 w-6 text-slate-400"
              aria-hidden="true"
            />
            <h2 className="mt-2.5 text-sm font-semibold text-slate-900">
              No complaint found for{' '}
              <span className="font-mono tabular-nums">{searchedCode}</span>
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Double-check your secret code, or submit a new anonymous
              complaint.
            </p>
            {onRaiseComplaint && (
              <button
                type="button"
                onClick={onRaiseComplaint}
                className="mt-4 inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                <span>Raise a complaint</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}
