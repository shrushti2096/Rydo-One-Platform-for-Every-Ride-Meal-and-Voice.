import type { ReactNode } from 'react';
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

export function Layout({
  children,
  activeTarget,
  isSignedIn,
  userRole,
  onNavigate,
  onSignOut,
}: LayoutProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Navbar
        activeTarget={activeTarget}
        isSignedIn={isSignedIn}
        userRole={userRole}
        onNavigate={onNavigate}
        onSignOut={onSignOut}
      />
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
