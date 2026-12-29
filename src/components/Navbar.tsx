import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { ROLE_HOME_PATHS, type UserRole } from '../types';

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

const NAV_TARGET_PATHS: Record<Exclude<NavTarget, 'home'>, string> = {
  'live-bus': '/student/bus',
  'mess-menu': '/student/menu',
  'driver-students': '/driver/students',
  'mess-demand': '/mess/demand',
  'mess-dishes': '/mess/dishes',
  'mess-results': '/mess/results',
  'mess-publish': '/mess/publish',
  'mess-complaints': '/mess/complaints',
  'mess-feedback': '/mess/feedback',
  'coordinator-complaints': '/coordinator/complaints',
  'coordinator-feedback': '/coordinator/feedback',
  'warden-complaints': '/warden/complaints',
  'warden-feedback': '/warden/feedback',
  'admin-users': '/admin/users',
  'admin-buses': '/admin/buses',
  'complaint-board': '/complaint-board',
  'track-complaint': '/student/complaints/track',
  profile: '/profile',
  login: '/login',
};

function getNavHref(
  target: Exclude<NavTarget, 'login'>,
  userRole?: UserRole
): string {
  if (target === 'home') {
    return userRole ? ROLE_HOME_PATHS[userRole] : '/';
  }
  return NAV_TARGET_PATHS[target];
}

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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  function handleLinkClick(
    event: React.MouseEvent<HTMLAnchorElement>,
    target: NavTarget
  ) {
    // Allow modified clicks (Cmd/Ctrl/Shift/middle) to open real hrefs in new tabs.
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    ) {
      return;
    }
    if (onNavigate) {
      event.preventDefault();
      onNavigate(target);
      setMobileMenuOpen(false);
    }
  }

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6 lg:gap-8">
        <a
          href={isSignedIn && userRole ? ROLE_HOME_PATHS[userRole] : '/'}
          onClick={(event) => handleLinkClick(event, isSignedIn ? 'home' : 'login')}
          className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <img
            src="/icon.png"
            alt="Rydo"
            className="h-7 w-7 rounded-md object-cover"
            referrerPolicy="no-referrer"
          />
          <span>Rydo</span>
        </a>

        {navLinks.length > 0 && (
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-4 text-sm font-medium md:flex lg:gap-6"
          >
            {navLinks.map((link) => {
              const active = activeTarget === link.target;
              return (
                <a
                  key={link.target}
                  href={getNavHref(link.target, userRole)}
                  onClick={(event) => handleLinkClick(event, link.target)}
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

        <div className="flex items-center gap-2 shrink-0">
          {isSignedIn ? (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onSignOut?.();
              }}
              className="hidden min-h-[38px] cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 md:inline-flex md:items-center"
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

          {isSignedIn && navLinks.length > 0 && (
            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-menu"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 md:hidden"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>

      {isSignedIn && mobileMenuOpen && navLinks.length > 0 && (
        <nav
          id="mobile-nav-menu"
          aria-label="Mobile navigation"
          className="border-t border-slate-200 bg-white px-6 py-4 md:hidden"
        >
          <div className="flex flex-col space-y-1">
            {navLinks.map((link) => {
              const active = activeTarget === link.target;
              return (
                <a
                  key={link.target}
                  href={getNavHref(link.target, userRole)}
                  onClick={(event) => handleLinkClick(event, link.target)}
                  className={`rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                    active
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {link.label}
                </a>
              );
            })}
            <div className="border-t border-slate-200 pt-3 mt-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignOut?.();
                }}
                className="flex min-h-[40px] w-full cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                Log out
              </button>
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}
