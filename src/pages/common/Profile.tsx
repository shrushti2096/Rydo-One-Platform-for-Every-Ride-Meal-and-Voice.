import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  LogOut,
  Save,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { ROLE_LABELS } from '../../types';

interface ProfileProps {
  onSignIn?: () => void;
  onLoggedOut?: () => void;
}

interface BusSummary {
  busCode: string;
  routeName: string;
  stopName?: string;
}

const MIN_PASSWORD_LENGTH = 8;
const PHONE_PATTERN = /^[0-9+\-\s()]{5,20}$/;
const DRIVER_ACTIVE_TRIP_KEY = 'smart-hostel-driver-active-trip';
const STUDENT_BOARDING_KEY = 'smart-hostel-boarding-intent';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SH';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function readLocalDriverRoute(): string | null {
  try {
    const raw = window.localStorage.getItem(DRIVER_ACTIVE_TRIP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { routeCode?: unknown };
    if (typeof parsed.routeCode === 'string' && parsed.routeCode.trim()) {
      return parsed.routeCode.trim();
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

function readLocalStudentIntent(): { routeCode: string; stopName?: string } | null {
  try {
    const raw = window.localStorage.getItem(STUDENT_BOARDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      routeCode?: unknown;
      stopName?: unknown;
    };
    if (typeof parsed.routeCode === 'string' && parsed.routeCode.trim()) {
      return {
        routeCode: parsed.routeCode.trim(),
        stopName:
          typeof parsed.stopName === 'string' && parsed.stopName.trim()
            ? parsed.stopName.trim()
            : undefined,
      };
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

export default function Profile({ onSignIn, onLoggedOut }: ProfileProps) {
  const { user, refreshProfile, signOut } = useAuth();

  const [phone, setPhone] = useState(user?.phone ?? '');
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneMessage, setPhoneMessage] = useState<string | null>(null);

  const [busSummary, setBusSummary] = useState<BusSummary | null>(null);
  const [loadingBus, setLoadingBus] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);

  useEffect(() => {
    setPhone(user?.phone ?? '');
  }, [user]);

  useEffect(() => {
    if (!user || (user.role !== 'student' && user.role !== 'driver')) {
      setBusSummary(null);
      setLoadingBus(false);
      return;
    }

    let cancelled = false;

    async function loadBusAndRoute() {
      if (!user) return;
      setLoadingBus(true);

      let foundCode: string | null = null;
      let foundStop: string | undefined;

      if (user.role === 'driver') {
        foundCode = readLocalDriverRoute();
      } else if (user.role === 'student') {
        const localIntent = readLocalStudentIntent();
        if (localIntent) {
          foundCode = localIntent.routeCode;
          foundStop = localIntent.stopName;
        }
        if (isSupabaseConfigured) {
          try {
            const { data, error } = await supabase
              .from('boarding_requests')
              .select('route_code, stop_name')
              .eq('student_id', user.id)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (!error && data && typeof data.route_code === 'string') {
              foundCode = data.route_code;
              if (typeof data.stop_name === 'string' && data.stop_name.trim()) {
                foundStop = data.stop_name.trim();
              }
            }
          } catch {
            // Fall back to local intent if boarding_requests is unavailable.
          }
        }
      }

      if (!foundCode && isSupabaseConfigured && (user.role === 'driver' || user.role === 'student')) {
        try {
          const { data, error } = await supabase
            .from('bus_routes')
            .select('code, name')
            .eq('active', true)
            .order('code', { ascending: true })
            .limit(1)
            .maybeSingle();

          if (!cancelled && !error && data && typeof data.code === 'string') {
            setBusSummary({
              busCode: data.code,
              routeName:
                typeof data.name === 'string' && data.name.trim()
                  ? data.name.trim()
                  : `Route ${data.code}`,
              stopName: foundStop,
            });
            setLoadingBus(false);
            return;
          }
        } catch {
          // Leave summary empty if table is unavailable.
        }
      }

      if (!foundCode) {
        if (!cancelled) {
          setBusSummary(null);
          setLoadingBus(false);
        }
        return;
      }

      let routeName = `Route ${foundCode}`;
      if (isSupabaseConfigured) {
        try {
          const { data, error } = await supabase
            .from('bus_routes')
            .select('code, name')
            .eq('code', foundCode)
            .maybeSingle();

          if (!error && data && typeof data.name === 'string' && data.name.trim()) {
            routeName = data.name.trim();
          }
        } catch {
          // Fall back to code label if bus_routes is unavailable.
        }
      }

      if (!cancelled) {
        setBusSummary({
          busCode: foundCode,
          routeName,
          stopName: foundStop,
        });
        setLoadingBus(false);
      }
    }

    void loadBusAndRoute();
    return () => {
      cancelled = true;
    };
  }, [user]);

  async function handleSavePhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setPhoneError(null);
    setPhoneMessage(null);

    const trimmedPhone = phone.trim();
    if (trimmedPhone && !PHONE_PATTERN.test(trimmedPhone)) {
      setPhoneError(
        'Enter a valid phone number (5 to 20 digits, spaces, +, -, or parentheses).'
      );
      return;
    }

    if (!isSupabaseConfigured) {
      setPhoneError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    setSavingPhone(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ phone: trimmedPhone || null })
        .eq('id', user.id);

      if (error) {
        setPhoneError(error.message || 'Could not update your phone number.');
        return;
      }

      await refreshProfile();
      setPhoneMessage(
        trimmedPhone
          ? 'Your phone number has been updated.'
          : 'Your phone number has been cleared.'
      );
    } catch {
      setPhoneError(
        'Unable to reach Supabase right now. Check your connection and try again.'
      );
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordMessage(null);

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordError(
        `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }

    if (!isSupabaseConfigured) {
      setPasswordError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    setSavingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        setPasswordError(error.message || 'Could not update your password.');
        return;
      }

      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage('Your password has been updated.');
    } catch {
      setPasswordError(
        'Unable to reach Supabase right now. Check your connection and try again.'
      );
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleLogout() {
    await signOut();
    onLoggedOut?.();
  }

  if (!user) {
    return (
      <section className="mx-auto max-w-md py-12">
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            My Profile
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Sign in to view your account details, update your phone number,
            change your password, or log out.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="mt-6 inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>Sign in</span>
          </button>
        </div>
      </section>
    );
  }

  const busDisplayValue = loadingBus
    ? 'Loading...'
    : busSummary
      ? busSummary.busCode
      : user.role === 'driver'
        ? 'No active bus selected'
        : 'Not selected yet';

  const routeDisplayValue = loadingBus
    ? 'Loading...'
    : busSummary
      ? busSummary.stopName
        ? `${busSummary.routeName} (${busSummary.stopName})`
        : busSummary.routeName
      : user.role === 'driver'
        ? 'Start a trip on Trip Control'
        : 'Pick a route on Live Bus';

  const showsBusDetails = user.role === 'student' || user.role === 'driver';

  const readOnlyDetails: Array<{ label: string; value: string; tabular?: boolean }> = [
    { label: 'Full name', value: user.fullName },
    { label: 'Phone number', value: user.phone || 'Not added yet', tabular: Boolean(user.phone) },
    ...(showsBusDetails
      ? [
          { label: 'Bus', value: busDisplayValue, tabular: Boolean(busSummary) },
          { label: 'Route', value: routeDisplayValue },
        ]
      : []),
    { label: 'Email address', value: user.email },
    { label: 'Role', value: ROLE_LABELS[user.role] },
  ];

  if (user.studentId) {
    readOnlyDetails.push({
      label: 'Student ID',
      value: user.studentId,
      tabular: true,
    });
  }
  if (user.hostel || user.hostelBlock) {
    readOnlyDetails.push({
      label: 'Hostel',
      value: user.hostel ?? user.hostelBlock ?? '',
    });
  }
  if (user.roomNumber) {
    readOnlyDetails.push({
      label: 'Room number',
      value: user.roomNumber,
      tabular: true,
    });
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white">
            {getInitials(user.fullName)}
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-slate-900">
              {user.fullName}
            </h1>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <span className="truncate">{user.email}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-indigo-700">
                {ROLE_LABELS[user.role]}
              </span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleLogout()}
          className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 sm:self-auto"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          <span>Log out</span>
        </button>
      </header>

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Account Details
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {showsBusDetails
              ? 'Your name, phone number, assigned bus, and route.'
              : 'Your name, phone number, email, and role.'}
          </p>
        </div>

        <dl className="grid gap-4 sm:grid-cols-2">
          {readOnlyDetails.map((item) => (
            <div
              key={item.label}
              className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3"
            >
              <dt className="text-xs font-medium text-slate-500">
                {item.label}
              </dt>
              <dd
                className={`mt-0.5 truncate text-sm font-medium text-slate-900 ${
                  item.tabular ? 'tabular-nums' : ''
                }`}
              >
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <form
        onSubmit={handleSavePhone}
        noValidate
        className="space-y-5 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Edit Phone Number
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Keep your contact number up to date for hostel notices and urgent
            updates.
          </p>
        </div>

        <div className="max-w-md space-y-1.5">
          <label
            htmlFor="profile-phone"
            className="block text-sm font-medium text-slate-800"
          >
            Phone number
          </label>
          <input
            id="profile-phone"
            type="tel"
            autoComplete="tel"
            value={phone}
            disabled={savingPhone}
            onChange={(event) => {
              setPhone(event.target.value);
              setPhoneError(null);
              setPhoneMessage(null);
            }}
            placeholder="e.g., +91 98765 43210"
            className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
          />
        </div>

        {phoneError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{phoneError}</span>
          </div>
        )}

        {phoneMessage && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
            <span>{phoneMessage}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={savingPhone}
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap shrink-0"
        >
          {savingPhone ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Saving...</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>Save phone</span>
            </>
          )}
        </button>
      </form>

      <form
        onSubmit={handleChangePassword}
        noValidate
        className="space-y-5 rounded-xl border border-slate-200 bg-white p-6"
      >
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Change Password
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Choose a strong password with at least {MIN_PASSWORD_LENGTH}{' '}
            characters.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="profile-new-password"
              className="block text-sm font-medium text-slate-800"
            >
              New password
            </label>
            <div className="relative">
              <input
                id="profile-new-password"
                type={showNewPassword ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={savingPassword}
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  setPasswordError(null);
                  setPasswordMessage(null);
                }}
                placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center text-slate-500 hover:text-slate-800"
              >
                {showNewPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="profile-confirm-password"
              className="block text-sm font-medium text-slate-800"
            >
              Confirm new password
            </label>
            <div className="relative">
              <input
                id="profile-confirm-password"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={savingPassword}
                value={confirmPassword}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  setPasswordError(null);
                  setPasswordMessage(null);
                }}
                placeholder="Re-enter password"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={
                  showConfirmPassword
                    ? 'Hide confirm password'
                    : 'Show confirm password'
                }
                className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center text-slate-500 hover:text-slate-800"
              >
                {showConfirmPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {passwordError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            />
            <span>{passwordError}</span>
          </div>
        )}

        {passwordMessage && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
            <span>{passwordMessage}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={savingPassword}
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-400 whitespace-nowrap shrink-0"
        >
          {savingPassword ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Updating...</span>
            </>
          ) : (
            <span>Update password</span>
          )}
        </button>
      </form>
    </div>
  );
}
