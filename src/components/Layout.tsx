import { useEffect, useState, type ReactNode } from 'react';
import { Bell, MapPin, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { UserRole } from '../types';
import { Navbar, type NavTarget } from './Navbar';

interface LayoutProps {
  children: ReactNode;
  activeTarget?: NavTarget;
  isSignedIn?: boolean;
  userRole?: UserRole;
  onNavigate?: (target: NavTarget) => void;
  onSignOut?: () => void;
}

interface GlobalTripAlert {
  id: string;
  title: string;
  body: string;
}

export function Layout({
  children,
  activeTarget,
  isSignedIn,
  userRole,
  onNavigate,
  onSignOut,
}: LayoutProps) {
  const [tripAlert, setTripAlert] = useState<GlobalTripAlert | null>(null);

  // Listen for trip departure alerts across student, bus coordinator & warden pages.
  useEffect(() => {
    const receivesDepartureAlerts =
      userRole === 'student' ||
      userRole === 'coordinator' ||
      userRole === 'warden';
    if (!isSupabaseConfigured || !isSignedIn || !receivesDepartureAlerts) {
      setTripAlert(null);
      return;
    }

    const channel = supabase
      .channel(`global-trip-alerts-${userRole}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'trip_notifications' },
        (change) => {
          const row = change.new as {
            id?: string;
            title?: string;
            body?: string;
          } | null;
          if (!row?.title) return;
          setTripAlert({
            id: row.id ?? String(Date.now()),
            title: row.title,
            body: row.body ?? 'Open Live Bus to view the real-time location.',
          });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [isSignedIn, userRole]);

  // Hide the global banner on Live Bus since that page displays its own inline alert.
  const showGlobalAlert = Boolean(tripAlert && activeTarget !== 'live-bus');

  return (
    <div className="rydo-canvas min-h-screen text-slate-900">
      <Navbar
        activeTarget={activeTarget}
        isSignedIn={isSignedIn}
        userRole={userRole}
        onNavigate={onNavigate}
        onSignOut={onSignOut}
      />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {showGlobalAlert && tripAlert && (
          <div
            role="status"
            aria-live="polite"
            className="rydo-banner-enter mb-6 flex flex-col gap-3 rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50 via-white to-emerald-50 px-4 py-3.5 text-indigo-950 shadow-[0_8px_24px_-16px_rgba(15,110,122,0.3)] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
                <Bell className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold">{tripAlert.title}</p>
                <p className="mt-0.5 text-xs text-slate-600">
                  {tripAlert.body}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => {
                    setTripAlert(null);
                    onNavigate('live-bus');
                  }}
                  className="rydo-btn-primary inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap"
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Live Bus</span>
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss bus alert"
                onClick={() => setTripAlert(null)}
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        <div key={activeTarget ?? 'default'} className="rydo-page-enter">
          {children}
        </div>
      </main>
    </div>
  );
}
