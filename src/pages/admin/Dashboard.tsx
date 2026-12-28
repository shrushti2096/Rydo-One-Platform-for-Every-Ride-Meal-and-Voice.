import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bus,
  GraduationCap,
  Loader2,
  RefreshCw,
  Shield,
  UserCheck,
  UserCog,
  Users,
  Utensils,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { isMissingColumnError, isMissingTableError } from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { ROLE_LABELS, VALID_USER_ROLES, type UserRole } from '../../types';

interface AdminDashboardProps {
  onManageUsers?: () => void;
  onManageBusRoutes?: () => void;
  onOpenProfile?: () => void;
  onOpenBoard?: () => void;
  onSignOut?: () => void;
}

type RoleCounts = Record<UserRole, number>;

const EMPTY_COUNTS: RoleCounts = {
  student: 0,
  driver: 0,
  mess: 0,
  coordinator: 0,
  warden: 0,
  admin: 0,
};

const ROLE_ICONS: Record<UserRole, typeof Users> = {
  student: GraduationCap,
  driver: Bus,
  mess: Utensils,
  coordinator: UserCheck,
  warden: Shield,
  admin: UserCog,
};

const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  student: 'Hostel residents',
  driver: 'Campus bus drivers',
  mess: 'Mess kitchen & menu staff',
  coordinator: 'Bus coordinators',
  warden: 'Hostel wardens',
  admin: 'System administrators',
};

function normalizeRole(rawRole: string | null | undefined): UserRole | null {
  if (!rawRole) return null;
  const cleaned = rawRole.trim().toLowerCase();
  if (cleaned === 'mess_staff') return 'mess';
  if (VALID_USER_ROLES.includes(cleaned as UserRole)) {
    return cleaned as UserRole;
  }
  return null;
}

export default function AdminDashboard({
  onManageUsers,
  onManageBusRoutes,
  onOpenProfile,
  onOpenBoard,
}: AdminDashboardProps) {
  const { user } = useAuth();
  const [counts, setCounts] = useState<RoleCounts>(EMPTY_COUNTS);
  const [totalUsers, setTotalUsers] = useState(0);
  const [unassignedCount, setUnassignedCount] = useState(0);
  const [deactivatedCount, setDeactivatedCount] = useState(0);
  const [busStats, setBusStats] = useState({
    totalRoutes: 0,
    activeRoutes: 0,
    assignedDrivers: 0,
    totalStops: 0,
    liveTracking: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCounts = useCallback(async () => {
    setError(null);
    if (!isSupabaseConfigured) {
      setError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [profilesRes, routesFullRes, stopsRes, locationsRes, deactivatedRes] =
        await Promise.all([
          supabase.from('profiles').select('id, role'),
          supabase.from('bus_routes').select('code, active, driver_id, driver_name'),
          supabase.from('bus_stops').select('route_code'),
          supabase.from('bus_locations').select('route_code'),
          supabase.from('deactivated_users').select('user_id'),
        ]);

      if (profilesRes.error) {
        setError(
          profilesRes.error.message ||
            'Could not load user counts. Make sure your admin account has permission to read profiles.'
        );
        return;
      }

      const nextCounts: RoleCounts = { ...EMPTY_COUNTS };
      let unknown = 0;

      for (const row of profilesRes.data ?? []) {
        const role = normalizeRole((row as { role?: string | null }).role);
        if (role) {
          nextCounts[role] += 1;
        } else {
          unknown += 1;
        }
      }

      setCounts(nextCounts);
      setTotalUsers((profilesRes.data ?? []).length);
      setUnassignedCount(unknown);
      setDeactivatedCount(
        !deactivatedRes.error && Array.isArray(deactivatedRes.data)
          ? deactivatedRes.data.length
          : 0
      );

      let routeRows: Array<{
        active?: boolean | null;
        driver_id?: string | null;
        driver_name?: string | null;
      }> = [];

      if (!routesFullRes.error) {
        routeRows = (routesFullRes.data ?? []) as typeof routeRows;
      } else if (isMissingColumnError(routesFullRes.error)) {
        const basicRoutesRes = await supabase
          .from('bus_routes')
          .select('code, active');
        if (!basicRoutesRes.error && Array.isArray(basicRoutesRes.data)) {
          routeRows = basicRoutesRes.data as typeof routeRows;
        }
      } else if (!isMissingTableError(routesFullRes.error)) {
        routeRows = [];
      }

      setBusStats({
        totalRoutes: routeRows.length,
        activeRoutes: routeRows.filter((r) => r.active !== false).length,
        assignedDrivers: routeRows.filter((r) => Boolean(r.driver_id || r.driver_name))
          .length,
        totalStops:
          !stopsRes.error && Array.isArray(stopsRes.data) ? stopsRes.data.length : 0,
        liveTracking:
          !locationsRes.error && Array.isArray(locationsRes.data)
            ? locationsRes.data.length
            : 0,
      });
    } catch {
      setError('Unable to reach Supabase right now. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const channel = supabase
      .channel('admin-dashboard-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => void loadCounts()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bus_routes' },
        () => void loadCounts()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bus_stops' },
        () => void loadCounts()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bus_locations' },
        () => void loadCounts()
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadCounts]);

  const staffTotal =
    counts.driver +
    counts.mess +
    counts.coordinator +
    counts.warden +
    counts.admin;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            Admin
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Admin Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {user ? `Signed in as ${user.fullName}. ` : ''}Overview of hostel
            accounts by role.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadCounts()}
            disabled={loading}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          {onManageBusRoutes && (
            <button
              type="button"
              onClick={onManageBusRoutes}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <Bus className="h-4 w-4" aria-hidden="true" />
              <span>Buses &amp; Routes</span>
            </button>
          )}

          {onManageUsers && (
            <button
              type="button"
              onClick={onManageUsers}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span>Manage Users</span>
            </button>
          )}
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Summary: Users & Buses */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Users</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              totalUsers
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {deactivatedCount > 0
              ? `${deactivatedCount} deactivated`
              : 'All registered profiles'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Students</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              counts.student
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {staffTotal} staff &amp; admins
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Buses &amp; Routes</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              busStats.totalRoutes
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {busStats.activeRoutes} active · {busStats.totalStops} stops
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Drivers Assigned</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              busStats.assignedDrivers
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {busStats.liveTracking > 0
              ? `${busStats.liveTracking} sharing live GPS`
              : `${counts.driver} driver accounts`}
          </p>
        </div>
      </section>

      {/* Role Breakdown */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-1 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Users by Role
            </h2>
            <p className="text-xs text-slate-600">
              Live counts from your hostel profiles directory.
            </p>
          </div>
          {unassignedCount > 0 && (
            <p className="text-xs font-medium text-amber-700 tabular-nums">
              {unassignedCount} profile{unassignedCount === 1 ? '' : 's'} with
              unrecognized role
            </p>
          )}
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {VALID_USER_ROLES.map((role) => {
            const Icon = ROLE_ICONS[role];
            const count = counts[role];
            const share = totalUsers > 0 ? Math.round((count / totalUsers) * 100) : 0;

            return (
              <div
                key={role}
                className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-indigo-700">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {ROLE_LABELS[role]}
                      </p>
                      <p className="text-xs text-slate-500">
                        {ROLE_DESCRIPTIONS[role]}
                      </p>
                    </div>
                  </div>
                  <p className="text-2xl font-semibold text-slate-900 tabular-nums">
                    {loading ? '—' : count}
                  </p>
                </div>

                <div className="mt-4 space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                      style={{ width: `${loading ? 0 : share}%` }}
                    />
                  </div>
                  <p className="text-right text-[11px] font-medium text-slate-500 tabular-nums">
                    {loading ? '' : `${share}% of users`}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Quick Actions */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {onManageUsers && (
          <button
            type="button"
            onClick={onManageUsers}
            className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Manage Users
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                Add, edit, deactivate &amp; assign roles
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          </button>
        )}

        {onManageBusRoutes && (
          <button
            type="button"
            onClick={onManageBusRoutes}
            className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Buses &amp; Routes
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                Set up buses, stops &amp; assign drivers
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          </button>
        )}

        {onOpenBoard && (
          <button
            type="button"
            onClick={onOpenBoard}
            className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <div>
              <p className="text-sm font-semibold text-slate-900">
                Complaint Board
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                Review approved public complaints
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          </button>
        )}

        {onOpenProfile && (
          <button
            type="button"
            onClick={onOpenProfile}
            className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <div>
              <p className="text-sm font-semibold text-slate-900">
                My Profile
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                View details, edit phone, or change password
              </p>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          </button>
        )}
      </section>
    </div>
  );
}
