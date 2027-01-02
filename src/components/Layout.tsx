import { useEffect, useState, type ReactNode } from 'react';
import { Bell, CheckCircle2, MapPin, X } from 'lucide-react';
import { useTomorrowMenu } from '../hooks/useTomorrowMenu';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { UserRole } from '../types';
import { Navbar, type NavTarget } from './Navbar';
import { TomorrowMenuNotification } from './TomorrowMenuNotification';

const DISMISSED_MENU_KEY = 'rydo_dismissed_tomorrow_menu_v1';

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
  eventType: 'departed' | 'arrived';
  title: string;
  body: string;
}

function readDismissedMenuFingerprint(): string {
  try {
    return window.localStorage.getItem(DISMISSED_MENU_KEY) ?? '';
  } catch {
    return '';
  }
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
  const [dismissedMenuFp, setDismissedMenuFp] = useState<string>(readDismissedMenuFingerprint);

  const receivesMenuAlerts =
    Boolean(isSignedIn) && (userRole === 'student' || userRole === 'warden');

  const { summary: tomorrowMenu } = useTomorrowMenu({
    enabled: receivesMenuAlerts,
    channelKey: `layout-${userRole ?? 'guest'}`,
    onLiveUpdate: (updated) => {
      // Clear dismissal when mess staff publish or update tomorrow's menu.
      setDismissedMenuFp('');
      try {
        window.localStorage.removeItem(DISMISSED_MENU_KEY);
      } catch {
        // Ignore storage errors.
      }
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        document.hidden
      ) {
        try {
          new Notification(updated.title, {
            body: updated.body,
            icon: '/icon.png',
            tag: `rydo-menu-${updated.menuDate}`,
          });
        } catch {
          // Ignore browser notification errors.
        }
      }
    },
  });

  // Listen for trip departure & arrival alerts across student, bus coordinator & warden pages.
  useEffect(() => {
    const receivesBusAlerts =
      userRole === 'student' ||
      userRole === 'coordinator' ||
      userRole === 'warden';
    if (!isSupabaseConfigured || !isSignedIn || !receivesBusAlerts) {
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
            event_type?: string | null;
            title?: string;
            body?: string;
          } | null;
          if (!row?.title) return;
          const eventType: 'departed' | 'arrived' =
            row.event_type === 'arrived' || /arrived/i.test(row.title)
              ? 'arrived'
              : 'departed';
          const body =
            row.body ??
            (eventType === 'arrived'
              ? 'The bus has reached its destination.'
              : 'Open Live Bus to view the real-time location.');

          setTripAlert({
            id: row.id ?? String(Date.now()),
            eventType,
            title: row.title,
            body,
          });

          // Show a native browser popup when the tab is in the background and permission is granted.
          if (
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted' &&
            document.hidden
          ) {
            try {
              new Notification(row.title, { body, icon: '/icon.png' });
            } catch {
              // Ignore browser notification errors.
            }
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [isSignedIn, userRole]);

  // Hide the global banner on Live Bus since that page displays its own inline alert.
  const showGlobalAlert = Boolean(tripAlert && activeTarget !== 'live-bus');
  const isArrived = tripAlert?.eventType === 'arrived';

  // Show the global menu notification on secondary pages (Home and Menu render it inline).
  const showGlobalMenuAlert = Boolean(
    receivesMenuAlerts &&
      tomorrowMenu &&
      tomorrowMenu.fingerprint !== dismissedMenuFp &&
      activeTarget !== 'home' &&
      activeTarget !== 'mess-menu'
  );

  function handleDismissMenuAlert() {
    if (!tomorrowMenu) return;
    setDismissedMenuFp(tomorrowMenu.fingerprint);
    try {
      window.localStorage.setItem(DISMISSED_MENU_KEY, tomorrowMenu.fingerprint);
    } catch {
      // Ignore storage errors.
    }
  }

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
            className={`rydo-banner-enter mb-6 flex flex-col gap-3 rounded-2xl border px-4 py-3.5 shadow-[0_8px_24px_-16px_rgba(15,110,122,0.3)] sm:flex-row sm:items-center sm:justify-between ${
              isArrived
                ? 'border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-teal-50 text-emerald-950'
                : 'border-indigo-200 bg-gradient-to-r from-indigo-50 via-white to-emerald-50 text-indigo-950'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  isArrived
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-indigo-100 text-indigo-700'
                }`}
              >
                {isArrived ? (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Bell className="h-4 w-4" aria-hidden="true" />
                )}
              </div>
              <div>
                <p className="text-sm font-semibold">{tripAlert.title}</p>
                <p className="mt-0.5 text-xs text-slate-600">
                  {tripAlert.body}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
              {onNavigate && !isArrived && (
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
        {showGlobalMenuAlert && tomorrowMenu && (
          <div className="mb-6">
            <TomorrowMenuNotification
              summary={tomorrowMenu}
              variant="banner"
              defaultExpanded={false}
              showDesktopAlertButton
              onOpenMenu={onNavigate ? () => onNavigate('mess-menu') : undefined}
              onDismiss={handleDismissMenuAlert}
            />
          </div>
        )}
        <div key={activeTarget ?? 'default'} className="rydo-page-enter">
          {children}
        </div>
      </main>
    </div>
  );
}
