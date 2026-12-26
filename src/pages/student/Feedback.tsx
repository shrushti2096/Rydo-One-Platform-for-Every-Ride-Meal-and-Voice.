import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { supabaseConfig } from '../../lib/supabase';

const FEEDBACK_CATEGORIES = [
  'Mess',
  'Bus / Transport',
  'Cleanliness',
  'Hostel Facilities',
  'General',
] as const;

type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

const RATING_LABELS: Record<number, string> = {
  1: 'Poor',
  2: 'Fair',
  3: 'Good',
  4: 'Very good',
  5: 'Excellent',
};

const MAX_MESSAGE_LENGTH = 1000;
const LOCAL_STORAGE_KEY = 'smart-hostel-local-feedback';

function saveLocalFeedback(entry: {
  id: string;
  category: FeedbackCategory;
  rating: number;
  message: string;
  created_at: string;
}) {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    const existing = raw ? (JSON.parse(raw) as unknown[]) : [];
    const next = Array.isArray(existing) ? [entry, ...existing].slice(0, 25) : [entry];
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage write errors.
  }
}

export default function StudentFeedback() {
  const [category, setCategory] = useState<FeedbackCategory>('Mess');
  const [rating, setRating] = useState<number>(0);
  const [hoveredRating, setHoveredRating] = useState<number>(0);
  const [message, setMessage] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    category: FeedbackCategory;
    rating: number;
    syncedToServer: boolean;
  } | null>(null);

  const activeStars = hoveredRating || rating;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (rating < 1 || rating > 5) {
      setError('Please select a rating between 1 and 5 stars.');
      return;
    }

    const trimmedMessage = message.trim();
    if (trimmedMessage.length < 10) {
      setError('Please write at least 10 characters so staff can act on your feedback.');
      return;
    }

    setSubmitting(true);

    // Strictly anonymous payload: no user ID, email, or name is included.
    const payload = {
      category,
      rating,
      message: trimmedMessage,
      created_at: new Date().toISOString(),
    };

    const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
    const anonKey = supabaseConfig.anonKey;
    let syncedToServer = false;

    if (baseUrl && anonKey) {
      try {
        const response = await fetch(`${baseUrl}/rest/v1/feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
            Prefer: 'return=minimal',
          },
          body: JSON.stringify(payload),
        });
        if (response.ok) {
          syncedToServer = true;
        }
      } catch {
        syncedToServer = false;
      }
    }

    if (!syncedToServer) {
      saveLocalFeedback({
        id: `fb-${Date.now()}`,
        ...payload,
      });
    }

    setSubmitted({ category, rating, syncedToServer });
    setSubmitting(false);
  }

  function handleReset() {
    setSubmitted(null);
    setCategory('Mess');
    setRating(0);
    setHoveredRating(0);
    setMessage('');
    setError(null);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="border-b border-slate-200 pb-5">
        <p className="text-xs font-medium text-slate-500">
          Student Portal
          <span className="mx-1.5" aria-hidden="true">
            ·
          </span>
          Anonymous Submission
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
          Give Feedback
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Share honest suggestions about meals, transport, or hostel life. Your
          identity is never recorded.
        </p>
      </header>

      {submitted ? (
        <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
            <CheckCircle2
              className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">
                Thank you for your feedback
              </h2>
              <p className="mt-1 text-sm text-emerald-800">
                Your anonymous {submitted.rating}/5 rating for{' '}
                <span className="font-medium">{submitted.category}</span> has
                been{' '}
                {submitted.syncedToServer
                  ? 'sent to hostel staff.'
                  : 'saved on this device. Add the feedback table in Supabase to deliver it to staff dashboards.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleReset}
            className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 sm:w-auto sm:px-6"
          >
            Send more feedback
          </button>
        </section>
      ) : (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 sm:p-8"
        >
          <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700"
              aria-hidden="true"
            />
            <span>
              This form is completely anonymous. Your name, email, and user ID
              are never sent or saved with your feedback.
            </span>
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

          {/* Category */}
          <div className="space-y-2">
            <label className="block text-sm font-medium text-slate-800">
              Topic
            </label>
            <div
              role="group"
              aria-label="Feedback topic"
              className="flex flex-wrap gap-2"
            >
              {FEEDBACK_CATEGORIES.map((item) => {
                const active = category === item;
                return (
                  <button
                    key={item}
                    type="button"
                    disabled={submitting}
                    onClick={() => setCategory(item)}
                    className={`min-h-[38px] rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-indigo-700 bg-indigo-50 text-indigo-900'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rating */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <label className="block text-sm font-medium text-slate-800">
                Rating
              </label>
              <span className="text-xs font-medium text-slate-600">
                {activeStars > 0
                  ? `${activeStars} / 5 · ${RATING_LABELS[activeStars]}`
                  : 'Select stars'}
              </span>
            </div>

            <div
              className="flex items-center gap-2"
              role="radiogroup"
              aria-label="Star rating"
              onMouseLeave={() => setHoveredRating(0)}
            >
              {[1, 2, 3, 4, 5].map((value) => {
                const filled = value <= activeStars;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={rating === value}
                    aria-label={`${value} star${value === 1 ? '' : 's'} - ${RATING_LABELS[value]}`}
                    disabled={submitting}
                    onMouseEnter={() => setHoveredRating(value)}
                    onClick={() => {
                      setRating(value);
                      if (error) setError(null);
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-white transition-colors hover:border-amber-300 hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed"
                  >
                    <Star
                      className={`h-5 w-5 transition-colors ${
                        filled
                          ? 'fill-amber-400 text-amber-500'
                          : 'text-slate-300'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Message */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label
                htmlFor="feedback-message"
                className="block text-sm font-medium text-slate-800"
              >
                Your feedback
              </label>
              <span className="font-mono text-xs tabular-nums text-slate-500">
                {message.length} / {MAX_MESSAGE_LENGTH}
              </span>
            </div>
            <textarea
              id="feedback-message"
              name="message"
              rows={5}
              required
              disabled={submitting}
              maxLength={MAX_MESSAGE_LENGTH}
              value={message}
              onChange={(event) => {
                setMessage(event.target.value);
                if (error) setError(null);
              }}
              placeholder="Tell us what is working well or what could be improved..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap shrink-0"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Sending anonymously...</span>
              </>
            ) : (
              <span>Send anonymous feedback</span>
            )}
          </button>
        </form>
      )}
    </div>
  );
}
