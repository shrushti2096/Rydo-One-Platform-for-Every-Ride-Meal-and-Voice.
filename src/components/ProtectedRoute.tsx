import { useEffect, type ReactNode } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { ROLE_LABELS, type UserRole } from '../types';

interface ProtectedRouteProps {
  children: ReactNode;
  allowedRoles?: UserRole[];
  onUnauthenticated?: () => void;
  onGoToRoleHome?: (role: UserRole) => void;
}

export function ProtectedRoute({
  children,
  allowedRoles,
  onUnauthenticated,
  onGoToRoleHome,
}: ProtectedRouteProps) {
  const { user, loading, profileError, signOut } = useAuth();

  useEffect(() => {
    if (!loading && !user && !profileError && onUnauthenticated) {
      onUnauthenticated();
    }
  }, [loading, user, profileError, onUnauthenticated]);

  if (loading) {
    return (
      <div className="flex min-h-[calc(100vh-10rem)] items-center justify-center px-4">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-700" aria-hidden="true" />
          <span>Checking session...</span>
        </div>
      </div>
    );
  }

  if (profileError && !user) {
    return (
      <section className="mx-auto max-w-md py-12">
        <div className="space-y-4 rounded-xl border border-rose-200 bg-white p-6 text-center">
          <ShieldAlert className="mx-auto h-7 w-7 text-rose-600" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-slate-900">
            Profile unavailable
          </h1>
          <p className="text-sm text-slate-600">{profileError}</p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Back to sign in
          </button>
        </div>
      </section>
    );
  }

  if (!user) {
    return null;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return (
      <section className="mx-auto max-w-md py-12">
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 text-center">
          <ShieldAlert className="mx-auto h-7 w-7 text-amber-600" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-slate-900">
            Access restricted
          </h1>
          <p className="text-sm text-slate-600">
            Your account role is{' '}
            <span className="font-semibold text-slate-900">
              {ROLE_LABELS[user.role]}
            </span>
            , which does not have permission to open this page.
          </p>
          {onGoToRoleHome && (
            <button
              type="button"
              onClick={() => onGoToRoleHome(user.role)}
              className="inline-flex min-h-[42px] cursor-pointer items-center justify-center rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Go to {ROLE_LABELS[user.role]} Home
            </button>
          )}
        </div>
      </section>
    );
  }

  return <>{children}</>;
}
