import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Bus,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  MessageSquareText,
  UtensilsCrossed,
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
    <section className="flex min-h-[calc(100vh-8rem)] w-full items-center justify-center py-6 sm:py-10">
      <div className="grid w-full max-w-[960px] items-stretch overflow-hidden rounded-3xl border border-iris-200/70 bg-white/95 shadow-[0_28px_68px_-28px_rgba(99,60,184,0.3)] lg:grid-cols-12">
        {/* Left Atmospheric Brand Panel (desktop) */}
        <div className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-[#0b7e94] via-[#4656c7] to-[#7c52d6] p-10 text-white lg:col-span-6 lg:flex">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -top-14 h-64 w-64 rounded-full bg-[#ff829f]/35 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-20 -left-16 h-72 w-72 rounded-full bg-[#2ab484]/35 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-10 bottom-20 h-44 w-44 rounded-full bg-[#f8bc4a]/25 blur-3xl"
          />

          <div className="relative z-10 flex items-center gap-3">
            {logoFailed ? (
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/20 ring-1 ring-white/30">
                <Building2 className="h-5 w-5 text-white" aria-hidden="true" />
              </div>
            ) : (
              <img
                src="/icon.png"
                alt="Rydo"
                className="h-11 w-11 rounded-2xl object-cover shadow-md ring-2 ring-white/40"
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
              />
            )}
            <div>
              <p className="text-lg font-bold tracking-tight">Rydo</p>
              <p className="text-xs text-white/80">Campus Transit &amp; Hostel Portal</p>
            </div>
          </div>

          <div className="relative z-10 my-10 space-y-5">
            <h2 className="text-3xl font-bold leading-tight tracking-tight text-white">
              Everything campus life needs, bright and connected.
            </h2>
            <p className="text-sm leading-relaxed text-white/85">
              Live shuttle tracking, daily mess menus, dish voting, and
              anonymous complaint resolution — unified for students, drivers,
              mess staff, coordinators, wardens, and admins.
            </p>

            <div className="grid gap-3 pt-2">
              <div className="flex items-center gap-3 rounded-2xl border border-white/20 bg-white/12 px-4 py-3 backdrop-blur-sm">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-400/90 text-white shadow-xs">
                  <Bus className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">Live Shuttle &amp; Alerts</p>
                  <p className="text-xs text-white/80">Instant College and Hostel departure updates</p>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-2xl border border-white/20 bg-white/12 px-4 py-3 backdrop-blur-sm">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/95 text-amber-950 shadow-xs">
                  <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">Daily Mess &amp; Voting</p>
                  <p className="text-xs text-white/80">Menus, RSVPs, and upcoming dish polls</p>
                </div>
              </div>

              <div className="flex items-center gap-3 rounded-2xl border border-white/20 bg-white/12 px-4 py-3 backdrop-blur-sm">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-400/95 text-white shadow-xs">
                  <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">Anonymous Care</p>
                  <p className="text-xs text-white/80">Private reporting with transparent tracking</p>
                </div>
              </div>
            </div>
          </div>

          <p className="relative z-10 text-xs text-white/75">
            Sign in with your college or hostel account to continue.
          </p>
        </div>

        {/* Right Sign-in Form */}
        <div className="flex flex-col justify-center bg-gradient-to-br from-white via-white to-iris-50/45 p-7 sm:p-10 lg:col-span-6">
          <div className="relative flex items-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-[#0b7e94] via-[#3b68d6] to-[#7c52d6] p-4 text-white shadow-sm lg:hidden">
            {logoFailed ? (
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20 text-white">
                <Building2 className="h-5 w-5" aria-hidden="true" />
              </div>
            ) : (
              <img
                src="/icon.png"
                alt="Rydo"
                className="h-10 w-10 rounded-xl object-cover shadow-sm ring-2 ring-white/40"
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
              />
            )}
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">
                Rydo
              </h1>
              <p className="text-xs text-white/85">
                Student and staff sign-in portal
              </p>
            </div>
          </div>

          <div className="h-6 lg:hidden" />

          {loading ? (
            <div className="flex items-center justify-center gap-2.5 py-10 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
              <span>Checking your session...</span>
            </div>
          ) : user ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 text-emerald-950">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">Signed in</p>
                  <p className="mt-0.5 truncate text-sm text-emerald-900">
                    {user.fullName}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-emerald-800">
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
                  className="rydo-btn-primary flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
                >
                  <span>Go to {ROLE_LABELS[user.role]} Home</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Welcome back
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Enter your hostel email and password to continue.
                </p>
              </div>

              {visibleError && (
                <div
                  role="alert"
                  className="rydo-banner-enter flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800"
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
                  className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-600 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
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
                    className="text-xs font-semibold text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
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
                    className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/60 py-2.5 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-600 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    disabled={submitting}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-xl text-slate-500 transition-colors hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-600 disabled:cursor-not-allowed"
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
                className="rydo-btn-primary flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 disabled:shadow-none whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign in</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>

              <p className="pt-1 text-center text-xs text-slate-500">
                Need an account? Contact your hostel admin to get access.
              </p>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
