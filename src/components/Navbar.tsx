import type { UserRole } from '../types';

export type NavTarget =
  | 'home'
  | 'live-bus'
  | 'mess-menu'
  | 'driver-students'
  | 'mess-demand'
  | 'mess-dishes'
  | 'mess-results'
  | 'mess-publish'
  | 'mess-complaints'
  | 'mess-feedback'
  | 'coordinator-complaints'
  | 'coordinator-feedback'
  | 'warden-complaints'
  | 'warden-feedback'
  | 'admin-users'
  | 'admin-buses'
  | 'complaint-board'
  | 'track-complaint'
  | 'profile'
  | 'login';

interface NavbarProps {
  activeTarget?: NavTarget;
  isSignedIn?: boolean;
  userRole?: UserRole;
  onNavigate?: (target: NavTarget) => void;
  onSignOut?: () => void;
}

export function Navbar({
  activeTarget = 'home',
  isSignedIn = false,
  userRole,
  onNavigate,
  onSignOut,
}: NavbarProps) {
  const navLinks: Array<{ target: Exclude<NavTarget, 'login'>; label: string }> =
    isSignedIn
      ? [
          { target: 'home', label: 'Home' },
          ...(userRole === 'student'
            ? [
                { target: 'live-bus' as const, label: 'Live Bus' },
                { target: 'mess-menu' as const, label: 'Menu' },
              ]
            : []),
          ...(userRole === 'driver'
            ? [{ target: 'driver-students' as const, label: 'Student Count' }]
            : []),
          ...(userRole === 'mess'
            ? [
                { target: 'mess-demand' as const, label: 'Demand' },
                { target: 'mess-dishes' as const, label: 'Dishes' },
                { target: 'mess-results' as const, label: 'Results' },
                { target: 'mess-publish' as const, label: 'Publish' },
                { target: 'mess-complaints' as const, label: 'Complaints' },
                { target: 'mess-feedback' as const, label: 'Feedback' },
              ]
            : []),
          ...(userRole === 'coordinator'
            ? [
                {
                  target: 'coordinator-complaints' as const,
                  label: 'Bus Complaints',
                },
                {
                  target: 'coordinator-feedback' as const,
                  label: 'Feedback',
                },
              ]
            : []),
          ...(userRole === 'warden'
            ? [
                { target: 'warden-complaints' as const, label: 'Complaints' },
                { target: 'warden-feedback' as const, label: 'Feedback' },
              ]
            : []),
          ...(userRole === 'admin'
            ? [
                { target: 'admin-users' as const, label: 'Users' },
                { target: 'admin-buses' as const, label: 'Buses' },
              ]
            : []),
          { target: 'complaint-board', label: 'Board' },
          { target: 'profile', label: 'My Profile' },
        ]
      : [];

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-6">
        <a
          href="/"
          onClick={(event) => {
            if (onNavigate) {
              event.preventDefault();
              onNavigate(isSignedIn ? 'home' : 'login');
            }
          }}
          className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <img
            src="/icon.png"
            alt="Smart Hostel"
            className="h-7 w-7 rounded-md object-cover"
            referrerPolicy="no-referrer"
          />
          <span>Smart Hostel</span>
        </a>

        {navLinks.length > 0 && (
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 text-sm font-medium md:flex"
          >
            {navLinks.map((link) => {
              const active = activeTarget === link.target;
              return (
                <a
                  key={link.target}
                  href={`/${link.target === 'home' ? '' : link.target}`}
                  onClick={(event) => {
                    if (onNavigate) {
                      event.preventDefault();
                      onNavigate(link.target);
                    }
                  }}
                  className={`transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                    active
                      ? 'text-indigo-700 underline underline-offset-8'
                      : 'text-slate-600 hover:text-slate-900 hover:underline hover:underline-offset-8'
                  }`}
                >
                  {link.label}
                </a>
              );
            })}
          </nav>
        )}

        <div className="flex items-center shrink-0">
          {isSignedIn ? (
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[38px] cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              Log out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate?.('login')}
              className="min-h-[38px] cursor-pointer rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
