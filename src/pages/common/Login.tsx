import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { ROLE_LABELS, type UserProfile } from '../../types';

interface LoginProps {
  onSuccess?: (user: UserProfile) => void;
  onForgotPassword?: () => void;
}

export default function Login({ onSuccess, onForgotPassword }: LoginProps) {
  const { user, loading, profileError, signIn, signOut } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);

  const visibleError = error ?? profileError;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Please enter your email address.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await signIn(trimmedEmail, password);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (!result.user) {
        setError('Sign-in succeeded, but your profile could not be loaded.');
        return;
      }
      setPassword('');
      onSuccess?.(result.user);
    } catch {
      setError('Unable to reach the sign-in service. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignOut() {
    await signOut();
    setEmail('');
    setPassword('');
    setError(null);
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
              Student and staff sign-in portal
            </p>
          </div>
        </div>

        <hr className="my-6 border-slate-200" />

        {loading ? (
          <div className="flex items-center justify-center gap-2.5 py-8 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-700" aria-hidden="true" />
            <span>Checking your session...</span>
          </div>
        ) : user ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold">Signed in</p>
                <p className="mt-0.5 truncate text-sm text-emerald-800">
                  {user.fullName}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-emerald-700">
                  <span className="truncate">{user.email}</span>
                  <span aria-hidden="true">·</span>
                  <span>{ROLE_LABELS[user.role]}</span>
                </p>
              </div>
            </div>

            {onSuccess && (
              <button
                type="button"
                onClick={() => onSuccess(user)}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                <span>Go to {ROLE_LABELS[user.role]} Home</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Sign in to your account
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Enter your hostel email and password to continue.
              </p>
            </div>

            {visibleError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800"
              >
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                  aria-hidden="true"
                />
                <span>{visibleError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-sm font-medium text-slate-800"
              >
                Email address
              </label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                disabled={submitting}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="student@hostel.edu"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-4">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-slate-800"
                >
                  Password
                </label>
                <a
                  href="/forgot-password"
                  onClick={(event) => {
                    if (onForgotPassword) {
                      event.preventDefault();
                      onForgotPassword();
                    }
                  }}
                  className="text-xs font-medium text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
                >
                  Forgot password?
                </a>
              </div>

              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  disabled={submitting}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Enter your password"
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

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap shrink-0"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Signing in...</span>
                </>
              ) : (
                <span>Sign in</span>
              )}
            </button>

            <p className="pt-1 text-center text-xs text-slate-500">
              Need an account? Contact your hostel admin to get access.
            </p>
          </form>
        )}
      </div>
    </section>
  );
}
