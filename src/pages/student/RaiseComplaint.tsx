import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Loader2,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { supabaseConfig } from '../../lib/supabase';
import type { ComplaintStatus } from '../../types';

interface RaiseComplaintProps {
  onTrackCode?: (code: string) => void;
}

const COMPLAINT_CATEGORIES = [
  'Electrical',
  'Plumbing / Water',
  'Room / Furniture',
  'Cleanliness',
  'Wi-Fi / Network',
  'Mess / Food',
  'Bus / Transport',
  'Safety / Other',
  'Sensitive / Private',
] as const;

type ComplaintPriority = 'normal' | 'urgent';
type ComplaintVisibility = 'public' | 'sensitive';

export interface StoredComplaint {
  tracking_code: string;
  title: string;
  description: string;
  category: string;
  priority: ComplaintPriority;
  location: string | null;
  status: ComplaintStatus;
  resolution_note: string | null;
  is_public?: boolean | null;
  approved?: boolean | null;
  is_sensitive?: boolean | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 2000;

export default function RaiseComplaint({ onTrackCode }: RaiseComplaintProps) {
  const [category, setCategory] = useState<string>(COMPLAINT_CATEGORIES[0]);
  const [priority, setPriority] = useState<ComplaintPriority>('normal');
  const [visibility, setVisibility] = useState<ComplaintVisibility>('public');
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [receipt, setReceipt] = useState<{
    code: string;
    title: string;
    category: string;
    visibility: ComplaintVisibility;
  } | null>(null);

  const isForcedSensitive = category === 'Sensitive / Private';
  const effectiveVisibility: ComplaintVisibility = isForcedSensitive
    ? 'sensitive'
    : visibility;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    const trimmedLocation = location.trim();

    if (!trimmedTitle) {
      setError('Please enter a subject for your complaint.');
      return;
    }
    if (trimmedDescription.length < 3) {
      setError('Please add a brief description of the issue.');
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

    setSubmitting(true);

    try {
      // Strictly anonymous request: sends ONLY the public apikey
      // (NEVER the student's session JWT or any Authorization header).
      // Matches live submit-complaint CORS (apikey, content-type, x-client-info) with Verify JWT OFF.
      const response = await fetch(`${baseUrl}/functions/v1/submit-complaint`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
        },
        body: JSON.stringify({
          title: trimmedTitle,
          description: trimmedDescription,
          category,
          priority,
          location: trimmedLocation || null,
          visibility: effectiveVisibility,
        }),
      });

      const rawText = await response.text();
      let body: Record<string, unknown> | null = null;
      try {
        body = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
      } catch {
        body = null;
      }

      const nestedData =
        body?.data && typeof body.data === 'object'
          ? (body.data as Record<string, unknown>)
          : null;

      const resolvedCode = [
        body?.tracking_code,
        body?.trackingCode,
        body?.code,
        body?.secret_code,
        body?.secretCode,
        nestedData?.tracking_code,
        nestedData?.trackingCode,
        nestedData?.code,
      ].find(
        (val): val is string =>
          typeof val === 'string' && /^SH-/i.test(val.trim())
      );

      if (!response.ok || !resolvedCode) {
        const serverMsg =
          (typeof body?.error === 'string' && body.error.trim()) ||
          (typeof body?.message === 'string' && body.message.trim()) ||
          (typeof body?.hint === 'string' && body.hint.trim()) ||
          '';

        if (response.status === 404 && !serverMsg.includes('complaints')) {
          setError(
            'The submit-complaint Edge Function is not deployed yet. Deploy it to Supabase with --no-verify-jwt.'
          );
        } else if (serverMsg) {
          setError(serverMsg);
        } else {
          setError(
            `Could not submit your complaint (HTTP ${response.status}). Check your Supabase Edge Function logs and ensure 004_complaints.sql has been run.`
          );
        }
        return;
      }

      const visRaw =
        typeof body?.visibility === 'string'
          ? body.visibility
          : typeof nestedData?.visibility === 'string'
            ? nestedData.visibility
            : effectiveVisibility;

      setReceipt({
        code: resolvedCode.trim().toUpperCase(),
        title: trimmedTitle,
        category,
        visibility: visRaw === 'sensitive' ? 'sensitive' : 'public',
      });
    } catch {
      setError(
        'Unable to reach the submit-complaint Edge Function. Make sure it is deployed, CORS allows Authorization/apikey, and check your connection.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyCode() {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(receipt.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function handleReset() {
    setReceipt(null);
    setTitle('');
    setLocation('');
    setDescription('');
    setPriority('normal');
    setVisibility('public');
    setCategory(COMPLAINT_CATEGORIES[0]);
    setError(null);
    setCopied(false);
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
            Anonymous Filing
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Raise Complaint
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Submit anonymously via secure Edge Function and save your secret
            tracking code. No user ID is ever stored or logged.
          </p>
        </div>

        {onTrackCode && !receipt && (
          <button
            type="button"
            onClick={() => onTrackCode('')}
            className="inline-flex cursor-pointer items-center gap-1 self-start text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline whitespace-nowrap shrink-0 sm:self-auto"
          >
            <span>Track existing</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </header>

      {receipt ? (
        <section className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
            <CheckCircle2
              className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">
                Complaint submitted anonymously
              </h2>
              <p className="mt-1 text-sm text-emerald-800">
                {receipt.visibility === 'sensitive'
                  ? 'Marked private and sensitive — visible only to the Warden and to you with your secret code.'
                  : 'Submitted for review. It will appear anonymously on the Complaint Board only after approval.'}
              </p>
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-5 text-center">
            <p className="text-xs font-medium text-slate-600">
              Your secret tracking code (shown only once)
            </p>
            <p className="font-mono text-2xl font-semibold tracking-wider tabular-nums text-slate-900 sm:text-3xl">
              {receipt.code}
            </p>
            <p className="text-xs text-slate-600">
              Save this code now — we only store a one-way cryptographic hash in
              the database, so this code cannot be recovered if lost.
            </p>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>Copy secret code</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            {onTrackCode && (
              <button
                type="button"
                onClick={() => onTrackCode(receipt.code)}
                className="flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <span>Track this complaint</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={handleReset}
              className="flex min-h-[44px] flex-1 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Raise another complaint
            </button>
          </div>
        </section>
      ) : (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 sm:p-8"
        >
          <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700"
              aria-hidden="true"
            />
            <span>
              Your session token, name, email, and user ID are never sent,
              stored, or logged. Only a one-way hash of your secret tracking
              code is saved so you alone can check replies.
            </span>
          </div>

          {/* Category + Priority */}
          <div className="grid gap-5 sm:grid-cols-12">
            <div className="space-y-1.5 sm:col-span-8">
              <label
                htmlFor="complaint-category"
                className="block text-sm font-medium text-slate-800"
              >
                Category
              </label>
              <select
                id="complaint-category"
                value={category}
                disabled={submitting}
                onChange={(event) => {
                  const next = event.target.value;
                  setCategory(next);
                  if (next === 'Sensitive / Private') {
                    setVisibility('sensitive');
                  }
                }}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
              >
                {COMPLAINT_CATEGORIES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5 sm:col-span-4">
              <label className="block text-sm font-medium text-slate-800">
                Priority
              </label>
              <div
                role="group"
                aria-label="Complaint priority"
                className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
              >
                {(['normal', 'urgent'] as const).map((level) => {
                  const active = priority === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      disabled={submitting}
                      onClick={() => setPriority(level)}
                      className={`min-h-[36px] flex-1 cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? level === 'urgent'
                            ? 'bg-rose-600 text-white shadow-sm'
                            : 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {level}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Visibility */}
          <div className="space-y-2">
            <label className="block text-sm font-medium text-slate-800">
              Visibility
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={submitting || isForcedSensitive}
                onClick={() => setVisibility('public')}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  effectiveVisibility === 'public'
                    ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Globe
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    effectiveVisibility === 'public'
                      ? 'text-indigo-700'
                      : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  <span className="block text-xs font-semibold">
                    Public (needs approval)
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-slate-600">
                    Appears anonymously on the Complaint Board after review.
                  </span>
                </span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => setVisibility('sensitive')}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 text-left transition-colors disabled:cursor-not-allowed ${
                  effectiveVisibility === 'sensitive'
                    ? 'border-slate-900 bg-slate-100 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Lock
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    effectiveVisibility === 'sensitive'
                      ? 'text-slate-900'
                      : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  <span className="block text-xs font-semibold">
                    Private / Sensitive
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-slate-600">
                    Visible only to the Warden and to you with your secret code.
                  </span>
                </span>
              </button>
            </div>
          </div>

          {/* Subject */}
          <div className="space-y-1.5">
            <label
              htmlFor="complaint-title"
              className="block text-sm font-medium text-slate-800"
            >
              Subject
            </label>
            <input
              id="complaint-title"
              type="text"
              required
              disabled={submitting}
              maxLength={MAX_TITLE_LENGTH}
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g., Water heater not working in washroom"
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
            />
          </div>

          {/* Optional Location */}
          <div className="space-y-1.5">
            <label
              htmlFor="complaint-location"
              className="block text-sm font-medium text-slate-800"
            >
              Area or block{' '}
              <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <input
              id="complaint-location"
              type="text"
              disabled={submitting}
              maxLength={120}
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="e.g., Block B, 2nd floor corridor"
              className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="complaint-description"
                className="block text-sm font-medium text-slate-800"
              >
                Details
              </label>
              <span className="font-mono text-xs tabular-nums text-slate-500">
                {description.length} / {MAX_DESCRIPTION_LENGTH}
              </span>
            </div>
            <textarea
              id="complaint-description"
              rows={5}
              required
              disabled={submitting}
              maxLength={MAX_DESCRIPTION_LENGTH}
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                if (error) setError(null);
              }}
              placeholder="Describe what happened and when you noticed it. Avoid personal info if you want to stay anonymous."
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
            />
          </div>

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

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-slate-800 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap shrink-0"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Submitting anonymously...</span>
              </>
            ) : (
              <span>Submit anonymous complaint</span>
            )}
          </button>
        </form>
      )}
    </div>
  );
}
