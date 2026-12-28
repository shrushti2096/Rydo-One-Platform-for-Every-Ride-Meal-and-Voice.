import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Info,
  Lightbulb,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { isMissingTableError } from '../lib/complaints';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export type FeedbackSummaryCategory = 'mess' | 'bus' | 'general';

type DatePreset = '7d' | '30d' | 'custom';
type IssuePriority = 'high' | 'medium' | 'low';

interface SummaryIssue {
  title: string;
  count: number;
  priority: IssuePriority;
}

interface SavedSummaryRow {
  id: string;
  category: FeedbackSummaryCategory;
  date_from: string;
  date_to: string;
  overview: string;
  main_issues: SummaryIssue[];
  positive_points: string[];
  suggested_actions: string[];
  comments_analyzed: number;
  total_matching: number;
  omitted_count: number;
  truncated_count: number;
  generated_at: string;
}

interface FeedbackSummaryPanelProps {
  category: FeedbackSummaryCategory;
  scopeLabel: string;
}

function toLocalDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getPresetRange(preset: '7d' | '30d'): { from: string; to: string } {
  const today = new Date();
  const start = new Date(today);
  const daysBack = preset === '7d' ? 6 : 29;
  start.setDate(today.getDate() - daysBack);
  return {
    from: toLocalDateInput(start),
    to: toLocalDateInput(today),
  };
}

function formatDateLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function normalizeSummaryRow(raw: Record<string, unknown>): SavedSummaryRow {
  const rawIssues = Array.isArray(raw.main_issues) ? raw.main_issues : [];
  const main_issues: SummaryIssue[] = rawIssues
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const title = typeof obj.title === 'string' ? obj.title : '';
      const count = Number(obj.count);
      const priority =
        obj.priority === 'high' || obj.priority === 'medium' || obj.priority === 'low'
          ? obj.priority
          : 'medium';
      if (!title || !Number.isFinite(count)) return null;
      return { title, count: Math.max(1, Math.round(count)), priority };
    })
    .filter((item): item is SummaryIssue => item !== null)
    .slice(0, 5);

  const toStringArray = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];

  return {
    id: String(raw.id ?? ''),
    category: (raw.category as FeedbackSummaryCategory) ?? 'general',
    date_from: String(raw.date_from ?? ''),
    date_to: String(raw.date_to ?? ''),
    overview: String(raw.overview ?? ''),
    main_issues,
    positive_points: toStringArray(raw.positive_points),
    suggested_actions: toStringArray(raw.suggested_actions),
    comments_analyzed: Number(raw.comments_analyzed ?? 0),
    total_matching: Number(raw.total_matching ?? raw.comments_analyzed ?? 0),
    omitted_count: Number(raw.omitted_count ?? 0),
    truncated_count: Number(raw.truncated_count ?? 0),
    generated_at: String(raw.generated_at ?? ''),
  };
}

function getPriorityStyles(priority: IssuePriority): { badge: string; label: string } {
  switch (priority) {
    case 'high':
      return {
        badge: 'bg-rose-50 text-rose-800 border-rose-200',
        label: 'High',
      };
    case 'low':
      return {
        badge: 'bg-slate-100 text-slate-700 border-slate-200',
        label: 'Low',
      };
    default:
      return {
        badge: 'bg-amber-50 text-amber-800 border-amber-200',
        label: 'Medium',
      };
  }
}

async function extractFunctionError(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === 'object') {
    const errObj = error as { context?: Response; message?: string };
    if (errObj.context instanceof Response) {
      try {
        const cloned = errObj.context.clone();
        const payload = (await cloned.json()) as { error?: string; message?: string };
        if (payload?.error === 'Not enough feedback') {
          return 'Not enough feedback. At least 5 comments are required in the selected date range.';
        }
        if (typeof payload?.error === 'string' && payload.error.trim()) {
          return payload.error;
        }
        if (typeof payload?.message === 'string' && payload.message.trim()) {
          return payload.message;
        }
      } catch {
        // Ignore JSON parse errors and fall back below.
      }
      if (errObj.context.status === 401) {
        return 'Your session expired. Please sign in again.';
      }
      if (errObj.context.status === 403) {
        return 'You do not have permission to generate summaries for this category.';
      }
      if (errObj.context.status === 429) {
        return 'Please wait a few minutes before generating another summary.';
      }
      if (errObj.context.status === 504) {
        return 'The summary request timed out. Please try again.';
      }
    }
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message;
    }
  }
  return fallback;
}

export function FeedbackSummaryPanel({
  category,
  scopeLabel,
}: FeedbackSummaryPanelProps) {
  const initialRange = useMemo(() => getPresetRange('7d'), []);
  const [preset, setPreset] = useState<DatePreset>('7d');
  const [customFrom, setCustomFrom] = useState(initialRange.from);
  const [customTo, setCustomTo] = useState(initialRange.to);

  const [summary, setSummary] = useState<SavedSummaryRow | null>(null);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeRange = useMemo(() => {
    if (preset === 'custom') {
      return { from: customFrom, to: customTo };
    }
    return getPresetRange(preset);
  }, [customFrom, customTo, preset]);

  const loadLatestSummary = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLoadingSaved(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('feedback_summaries')
        .select(
          'id, category, date_from, date_to, overview, main_issues, positive_points, suggested_actions, comments_analyzed, total_matching, omitted_count, truncated_count, generated_at'
        )
        .eq('category', category)
        .order('generated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) {
          setTableMissing(true);
          setSummary(null);
          return;
        }
        return;
      }

      setTableMissing(false);
      setSummary(data ? normalizeSummaryRow(data as Record<string, unknown>) : null);
    } finally {
      setLoadingSaved(false);
    }
  }, [category]);

  useEffect(() => {
    void loadLatestSummary();
  }, [loadLatestSummary]);

  useEffect(() => {
    if (!isSupabaseConfigured || tableMissing) return;

    const channel = supabase
      .channel(`feedback-summaries-${category}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'feedback_summaries',
          filter: `category=eq.${category}`,
        },
        (payload) => {
          if (payload.new && typeof payload.new === 'object') {
            setSummary(normalizeSummaryRow(payload.new as Record<string, unknown>));
            setErrorMsg(null);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [category, tableMissing]);

  const handleGenerate = async () => {
    if (!isSupabaseConfigured) {
      setErrorMsg('Supabase is not configured in this environment.');
      return;
    }

    if (!activeRange.from || !activeRange.to) {
      setErrorMsg('Please select both a start date and an end date.');
      return;
    }

    if (activeRange.to < activeRange.from) {
      setErrorMsg('End date must be on or after the start date.');
      return;
    }

    setGenerating(true);
    setErrorMsg(null);

    try {
      const { data, error } = await supabase.functions.invoke('summarize-feedback', {
        body: {
          dateFrom: activeRange.from,
          dateTo: activeRange.to,
        },
      });

      if (error) {
        const message = await extractFunctionError(
          error,
          'Could not generate summary right now. Please try again.'
        );
        setErrorMsg(message);
        return;
      }

      if (data && typeof data === 'object' && 'summary' in data && data.summary) {
        setSummary(normalizeSummaryRow(data.summary as Record<string, unknown>));
        setTableMissing(false);
      } else if (data && typeof data === 'object' && 'error' in data) {
        const errText = String((data as { error?: unknown }).error ?? 'Could not generate summary.');
        setErrorMsg(
          errText === 'Not enough feedback'
            ? 'Not enough feedback. At least 5 comments are required in the selected date range.'
            : errText
        );
      } else {
        await loadLatestSummary();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not generate summary right now. Please try again.'
      );
    } finally {
      setGenerating(false);
    }
  };

  return (
    <section
      aria-label="AI Feedback Summary"
      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
              <h2 className="text-base font-semibold tracking-tight text-slate-900">
                AI Feedback Summary
              </h2>
              <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                AI-generated, please check the original comments
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Turns anonymous {scopeLabel.toLowerCase()} comments into short action points. Personal details are masked before analysis.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={generating || tableMissing}
            className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap"
          >
            {generating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Generating…</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Generate summary</span>
              </>
            )}
          </button>
        </div>

        {/* Date Filter */}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div
            role="group"
            aria-label="Summary date range"
            className="inline-flex w-fit rounded-lg border border-slate-200 bg-white p-0.5"
          >
            {(
              [
                { id: '7d', label: 'Last 7 days' },
                { id: '30d', label: 'Last 30 days' },
                { id: 'custom', label: 'Custom range' },
              ] as const
            ).map((option) => {
              const active = preset === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setPreset(option.id);
                    setErrorMsg(null);
                  }}
                  className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <label className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span className="sr-only">Start date</span>
                <input
                  type="date"
                  value={customFrom}
                  max={customTo || undefined}
                  onChange={(e) => {
                    setCustomFrom(e.target.value);
                    setErrorMsg(null);
                  }}
                  className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-slate-400 focus:outline-none"
                />
              </label>
              <span className="text-slate-400">to</span>
              <label className="inline-flex items-center gap-1.5">
                <span className="sr-only">End date</span>
                <input
                  type="date"
                  value={customTo}
                  min={customFrom || undefined}
                  onChange={(e) => {
                    setCustomTo(e.target.value);
                    setErrorMsg(null);
                  }}
                  className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-slate-400 focus:outline-none"
                />
              </label>
            </div>
          )}

          <p className="text-[11px] text-slate-500 sm:ml-auto">
            New generation allowed once every 10 minutes
          </p>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {tableMissing && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-950">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <p>
              The <span className="font-mono">feedback_summaries</span> table is not set up yet. Run migration{' '}
              <span className="font-mono">012_feedback_summaries.sql</span> in Supabase SQL Editor and deploy the{' '}
              <span className="font-mono">summarize-feedback</span> Edge Function.
            </p>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <p>{errorMsg}</p>
          </div>
        )}

        {loadingSaved ? (
          <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-slate-400" aria-hidden="true" />
            <span>Loading latest saved summary…</span>
          </div>
        ) : !summary ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 py-6 text-center">
            <p className="text-sm font-medium text-slate-800">No saved summary yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Choose a date range with at least 5 comments and click{' '}
              <span className="font-medium text-slate-700">Generate summary</span>.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Overview */}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Overview
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-800">
                {summary.overview}
              </p>
            </div>

            {/* Main Issues */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Main issues ({summary.main_issues.length})
                </h3>
              </div>
              {summary.main_issues.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">
                  No recurring issues were identified in this period.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {summary.main_issues.map((issue, idx) => {
                    const styles = getPriorityStyles(issue.priority);
                    return (
                      <li
                        key={`${issue.title}-${idx}`}
                        className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900">{issue.title}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {issue.count} {issue.count === 1 ? 'mention' : 'mentions'}
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${styles.badge}`}
                          >
                            {styles.label} priority
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Positive Points & Suggested Actions */}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/40 p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span>Positive points</span>
                </div>
                {summary.positive_points.length === 0 ? (
                  <p className="mt-2 text-xs text-emerald-900/70">
                    No clear positive points mentioned in this range.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5 text-xs text-emerald-950">
                    {summary.positive_points.map((point, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-600" aria-hidden="true" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/40 p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-950">
                  <Lightbulb className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                  <span>Suggested actions</span>
                </div>
                {summary.suggested_actions.length === 0 ? (
                  <p className="mt-2 text-xs text-indigo-900/70">
                    No specific follow-up actions suggested.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5 text-xs text-indigo-950">
                    {summary.suggested_actions.map((action, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-indigo-600" aria-hidden="true" />
                        <span>{action}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Capping / Truncation notice */}
            {(summary.omitted_count > 0 || summary.truncated_count > 0) && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                <p>
                  {summary.omitted_count > 0 && (
                    <span>
                      Only the 200 newest comments were analysed; {summary.omitted_count} older{' '}
                      {summary.omitted_count === 1 ? 'comment was' : 'comments were'} left out.{' '}
                    </span>
                  )}
                  {summary.truncated_count > 0 && (
                    <span>
                      {summary.truncated_count}{' '}
                      {summary.truncated_count === 1 ? 'comment was' : 'comments were'} shortened to 500 characters.
                    </span>
                  )}
                </p>
              </div>
            )}

            {/* Metadata footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-slate-700 tabular-nums">
                  {summary.comments_analyzed} comments analysed
                </span>
                <span>
                  Range: {formatDateLabel(summary.date_from)} – {formatDateLabel(summary.date_to)}
                </span>
              </div>
              <div className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3 text-slate-400" aria-hidden="true" />
                <span>Generated {formatDateTime(summary.generated_at)}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
