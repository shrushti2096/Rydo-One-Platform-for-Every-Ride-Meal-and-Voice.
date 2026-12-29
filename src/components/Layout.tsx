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

  // Listen for trip start alerts across every student page (not just Live Bus).
  useEffect(() => {
    if (!isSupabaseConfigured || !isSignedIn || userRole !== 'student') {
      setTripAlert(null);
      return;
    }

    const channel = supabase
      .channel('global-student-trip-alerts')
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
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Navbar
        activeTarget={activeTarget}
        isSignedIn={isSignedIn}
        userRole={userRole}
        onNavigate={onNavigate}
        onSignOut={onSignOut}
      />
      <main className="mx-auto max-w-6xl px-6 py-8">
        {showGlobalAlert && tripAlert && (
          <div
            role="status"
            aria-live="polite"
            className="mb-6 flex flex-col gap-3 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3.5 text-indigo-950 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                <Bell className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold">{tripAlert.title}</p>
                <p className="mt-0.5 text-xs text-indigo-900/80">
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
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap"
                >
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Live Bus</span>
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss bus alert"
                onClick={() => setTripAlert(null)}
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-indigo-200 bg-white text-indigo-800 transition-colors hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
