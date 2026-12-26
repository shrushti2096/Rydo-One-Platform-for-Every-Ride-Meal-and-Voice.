import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface ResetPasswordProps {
  onBackToLogin?: () => void;
  onRequestNewLink?: () => void;
}

const MIN_PASSWORD_LENGTH = 8;

function readUrlError(): string | null {
  const hashString = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  const hashParams = new URLSearchParams(hashString);
  const queryParams = new URLSearchParams(window.location.search);

  return (
    hashParams.get('error_description') ??
    queryParams.get('error_description') ??
    hashParams.get('error') ??
    queryParams.get('error')
  );
}

export default function ResetPassword({
  onBackToLogin,
  onRequestNewLink,
}: ResetPasswordProps) {
  const { session, loading, isPasswordRecovery, clearPasswordRecovery, signOut } =
    useAuth();

  const [linkError, setLinkError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const hasValidRecoverySession = Boolean(isPasswordRecovery || session);

  useEffect(() => {
    const foundError = readUrlError();
    if (foundError) {
      setLinkError(foundError);
    }
  }, []);

  useEffect(() => {
    if (!loading && (window.location.hash || window.location.search)) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [loading]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!hasValidRecoverySession) {
      setError('This reset link is missing or expired. Please request a new one.');
      return;
    }
    if (!password) {
      setError('Please enter a new password.');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (!isSupabaseConfigured) {
      setError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password,
      });

      if (updateError) {
        setError(
          updateError.message ||
            'Could not update your password. Please request a new reset link.'
        );
        return;
      }

      clearPasswordRecovery();
      await signOut();
      setPassword('');
      setConfirmPassword('');
      setUpdated(true);
    } catch {
      setError(
        'Unable to reach the authentication service. Check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="flex min-h-[calc(100vh-8rem)] w-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-[440px] rounded-xl border border-slate-200 bg-white p-8">
        <div className="flex items-center gap-3">
          {logoFailed ? (
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </div>
          ) : (
            <img
              src="/icon.png"
              alt="Smart Hostel"
              className="h-10 w-10 rounded-lg object-cover"
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
            />
          )}
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Smart Hostel
            </h1>
            <p className="text-xs text-slate-500">
              Set a new account password
            </p>
          </div>
        </div>

        <hr className="my-6 border-slate-200" />

        {updated ? (
          <div className="space-y-5">
            <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold">Password updated</p>
                <p className="mt-1 text-sm text-emerald-800">
                  Your password has been changed. You can now sign in with your
                  new password.
                </p>
              </div>
            </div>

            <a
              href="/login"
              onClick={(event) => {
                if (onBackToLogin) {
                  event.preventDefault();
                  onBackToLogin();
                }
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Go to sign in</span>
            </a>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2.5 py-8 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-700" aria-hidden="true" />
            <span>Verifying reset link...</span>
          </div>
        ) : !hasValidRecoverySession || linkError ? (
          <div className="space-y-5">
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
            >
              <AlertCircle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold">Reset link unavailable</p>
                <p className="mt-1 text-amber-800">
                  {linkError
                    ? linkError.replace(/\+/g, ' ')
                    : 'Open this page directly from the password reset link sent to your email, or request a new link.'}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <a
                href="/forgot-password"
                onClick={(event) => {
                  if (onRequestNewLink) {
                    event.preventDefault();
                    onRequestNewLink();
                  }
                }}
                className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                Request a new reset link
              </a>

              <a
                href="/login"
                onClick={(event) => {
                  if (onBackToLogin) {
                    event.preventDefault();
                    onBackToLogin();
                  }
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                <span>Back to sign in</span>
              </a>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Create a new password
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Choose a strong password with at least {MIN_PASSWORD_LENGTH}{' '}
                characters.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="reset-password"
                className="block text-sm font-medium text-slate-800"
              >
                New password
              </label>
              <div className="relative">
                <input
                  id="reset-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  disabled={submitting}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  disabled={submitting}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-600 disabled:cursor-not-allowed"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="reset-confirm-password"
                className="block text-sm font-medium text-slate-800"
              >
                Confirm new password
              </label>
              <div className="relative">
                <input
                  id="reset-confirm-password"
                  name="confirmPassword"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  disabled={submitting}
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Re-enter your new password"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  disabled={submitting}
                  aria-label={
                    showConfirmPassword
                      ? 'Hide confirm password'
                      : 'Show confirm password'
                  }
                  className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-lg text-slate-500 transition-colors hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-600 disabled:cursor-not-allowed"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap shrink-0"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Updating password...</span>
                </>
              ) : (
                <span>Update password</span>
              )}
            </button>

            <div className="pt-1 text-center">
              <a
                href="/login"
                onClick={(event) => {
                  if (onBackToLogin) {
                    event.preventDefault();
                    onBackToLogin();
                  }
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to sign in</span>
              </a>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
