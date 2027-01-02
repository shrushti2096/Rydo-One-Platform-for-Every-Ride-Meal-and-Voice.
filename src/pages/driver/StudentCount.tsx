import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bus,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { BUS_BOARDING_CHANGED_EVENT, getBusChannelName } from '../../lib/busRealtime';
import { isMissingColumnError, isMissingTableError } from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface StudentCountProps {
  onBackToTrip?: () => void;
}

interface BusRouteRow {
  code: string;
  name: string;
  capacity?: number | null;
  active?: boolean | null;
  bus_number?: string | null;
  driver_id?: string | null;
  driver_name?: string | null;
}

interface ActiveTripRow {
  id: string;
  route_code: string;
  status: string;
  started_at: string;
}

interface StopCountRpcRow {
  stop_order: number;
  stop_name: string;
  waiting_count: number | string;
  latest_at: string | null;
}

interface StopCountSummary {
  stopOrder: number;
  stopName: string;
  waitingCount: number;
  latestAt: string | null;
}

type TimeWindow = 'trip' | '2h' | 'today' | 'all';

const ACTIVE_TRIP_STORAGE_KEY = 'smart-hostel-driver-active-trip';

function readActiveTripRoute(): string {
  try {
    const raw = window.localStorage.getItem(ACTIVE_TRIP_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { routeCode?: unknown };
    if (typeof parsed.routeCode === 'string' && parsed.routeCode.trim()) {
      return parsed.routeCode.trim().toUpperCase();
    }
  } catch {
    // Ignore storage read errors.
  }
  return '';
}

function isMissingFunctionError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === 'PGRST202' || error.code === '42883') return true;
  return /could not find the function|function .* does not exist/i.test(
    error.message ?? ''
  );
}

function getWindowCutoffIso(windowKey: TimeWindow): string | null {
  if (windowKey === 'all' || windowKey === 'trip') return null;
  if (windowKey === '2h') {
    return new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  }
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  return startOfToday.toISOString();
}

export default function StudentCount({ onBackToTrip }: StudentCountProps) {
  const { user } = useAuth();
  const isAdmin = (user?.role ?? '').toLowerCase() === 'admin';

  const [routes, setRoutes] = useState<BusRouteRow[]>([]);
  const [driverColMissing, setDriverColMissing] = useState(false);
  const [selectedRouteCode, setSelectedRouteCode] = useState<string>(() =>
    readActiveTripRoute()
  );
  const [manualRouteCode, setManualRouteCode] = useState<string>(
    () => readActiveTripRoute() || 'COLLEGE'
  );
  const [activeTrip, setActiveTrip] = useState<ActiveTripRow | null>(null);
  const [stopSummaries, setStopSummaries] = useState<StopCountSummary[]>([]);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('trip');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const activeRouteCode = (
    routes.length > 0 ? selectedRouteCode : manualRouteCode
  ).trim();

  const loadRoutes = useCallback(async () => {
    if (!isSupabaseConfigured) return;

    let nextRoutes: BusRouteRow[] = [];
    let lacksDriverCol = false;

    const fullRes = await supabase
      .from('bus_routes')
      .select('code, name, capacity, active, bus_number, driver_id, driver_name')
      .eq('active', true)
      .order('code', { ascending: true });

    if (!fullRes.error) {
      nextRoutes = (fullRes.data ?? []) as BusRouteRow[];
    } else if (isMissingColumnError(fullRes.error)) {
      lacksDriverCol = true;
      const basicRes = await supabase
        .from('bus_routes')
        .select('code, name, capacity, active')
        .eq('active', true)
        .order('code', { ascending: true });
      nextRoutes = basicRes.error ? [] : ((basicRes.data ?? []) as BusRouteRow[]);
    } else if (isMissingTableError(fullRes.error)) {
      setMigrationMissing(true);
      setRoutes([]);
      return;
    }

    setDriverColMissing(lacksDriverCol);
    setRoutes(nextRoutes);
    setSelectedRouteCode((prev) => {
      if (prev && nextRoutes.some((r) => r.code === prev)) return prev;
      const assigned = user?.id
        ? nextRoutes.find((r) => r.driver_id === user.id)
        : undefined;
      if (assigned) return assigned.code;
      const storedRoute = readActiveTripRoute();
      if (storedRoute && nextRoutes.some((r) => r.code === storedRoute)) {
        return storedRoute;
      }
      return nextRoutes[0]?.code ?? prev;
    });
  }, [user?.id]);

  useEffect(() => {
    void loadRoutes();
  }, [loadRoutes]);

  const loadCounts = useCallback(
    async (isManualRefresh = false) => {
      if (!isSupabaseConfigured) {
        setError(
          'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
        );
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (!activeRouteCode) {
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        // 1. Check active trip for this route (if bus_trips exists).
        let currentTrip: ActiveTripRow | null = null;
        let tripsMissing = false;
        const tripRes = await supabase
          .from('bus_trips')
          .select('id, route_code, status, started_at')
          .eq('route_code', activeRouteCode)
          .eq('status', 'active')
          .maybeSingle();

        if (isMissingTableError(tripRes.error)) {
          tripsMissing = true;
        } else if (!tripRes.error && tripRes.data) {
          currentTrip = tripRes.data as ActiveTripRow;
        }
        setActiveTrip(currentTrip);

        // If "Current trip" is selected but no trip is active right now, show stops with 0 waiting.
        if (timeWindow === 'trip' && !currentTrip && !tripsMissing) {
          const stopsRes = await supabase
            .from('bus_stops')
            .select('stop_order, name')
            .eq('route_code', activeRouteCode)
            .order('stop_order', { ascending: true });

          if (isMissingTableError(stopsRes.error)) {
            setMigrationMissing(true);
            setStopSummaries([]);
          } else {
            const emptyRows: StopCountSummary[] = (stopsRes.data ?? []).map((s) => ({
              stopOrder: Number(s.stop_order),
              stopName: String(s.name),
              waitingCount: 0,
              latestAt: null,
            }));
            setStopSummaries(emptyRows);
            setMigrationMissing(false);
          }
          setLastUpdated(new Date());
          return;
        }

        // 2. Fetch anonymous aggregate counts via security-definer RPC (zero student PII returned).
        const cutoffIso = getWindowCutoffIso(timeWindow);
        const rpcRes = await supabase.rpc('get_bus_stop_counts', {
          p_route_code: activeRouteCode,
          p_trip_id: timeWindow === 'trip' && currentTrip ? currentTrip.id : null,
          p_since: cutoffIso,
        });

        if (rpcRes.error) {
          if (isMissingFunctionError(rpcRes.error) || isMissingTableError(rpcRes.error)) {
            setMigrationMissing(true);
            setStopSummaries([]);
            setError(null);
          } else {
            setMigrationMissing(false);
            setStopSummaries([]);
            setError(
              rpcRes.error.message || 'Could not load anonymous stop counts.'
            );
          }
          return;
        }

        setMigrationMissing(false);
        const rows = (Array.isArray(rpcRes.data) ? rpcRes.data : []) as StopCountRpcRow[];
        setStopSummaries(
          rows.map((row) => ({
            stopOrder: Number(row.stop_order),
            stopName: String(row.stop_name || `Stop ${row.stop_order}`),
            waitingCount: Number(row.waiting_count) || 0,
            latestAt: row.latest_at ?? null,
          }))
        );
        setLastUpdated(new Date());
      } catch {
        setError(
          'Unable to reach Supabase right now. Check your connection and try again.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeRouteCode, timeWindow]
  );

  useEffect(() => {
    void loadCounts(false);
  }, [loadCounts]);

  // Refresh counts in real time when a student sends an anonymous boarding_changed ping
  // or when a trip starts/ends on this route (drivers never subscribe to raw student rows).
  useEffect(() => {
    if (!isSupabaseConfigured || !activeRouteCode || migrationMissing) return;

    const channel = supabase
      .channel(getBusChannelName(activeRouteCode))
      .on('broadcast', { event: BUS_BOARDING_CHANGED_EVENT }, () => {
        void loadCounts(true);
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bus_trips',
          filter: `route_code=eq.${activeRouteCode}`,
        },
        () => {
          void loadCounts(true);
        }
      )
      .subscribe();

    const pollTimer = window.setInterval(() => {
      void loadCounts(true);
    }, 15000);

    return () => {
      window.clearInterval(pollTimer);
      void supabase.removeChannel(channel);
    };
  }, [activeRouteCode, loadCounts, migrationMissing]);

  const activeRoute = useMemo(
    () => routes.find((r) => r.code === activeRouteCode) ?? null,
    [routes, activeRouteCode]
  );

  const visibleRoutes = useMemo(() => {
    if (isAdmin || driverColMissing || !user?.id) return routes;
    const assigned = routes.filter((r) => r.driver_id === user.id);
    return assigned.length > 0 ? assigned : routes;
  }, [isAdmin, driverColMissing, routes, user?.id]);

  const totalWaiting = useMemo(
    () => stopSummaries.reduce((sum, s) => sum + s.waitingCount, 0),
    [stopSummaries]
  );

  const stopsWithStudents = useMemo(
    () => stopSummaries.filter((s) => s.waitingCount > 0).length,
    [stopSummaries]
  );

  const maxStopCount = useMemo(
    () => Math.max(1, ...stopSummaries.map((s) => s.waitingCount)),
    [stopSummaries]
  );

  const capacityPercent =
    activeRoute?.capacity && activeRoute.capacity > 0
      ? Math.min(100, Math.round((totalWaiting / activeRoute.capacity) * 100))
      : null;

  return (
    <div className="rydo-page-enter space-y-6">
      <div className="rydo-hero-surface space-y-4 rounded-2xl p-5 sm:p-6">
        {onBackToTrip && (
          <button
            type="button"
            onClick={onBackToTrip}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-1 py-0.5 text-sm font-semibold text-blue-700 transition-colors hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Trip Control</span>
          </button>
        )}

        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-indigo-700">
              Driver Portal
              {lastUpdated && (
                <>
                  <span className="mx-1.5 text-slate-400" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-medium normal-case tracking-normal text-slate-500 tabular-nums">
                    Updated {lastUpdated.toLocaleTimeString()}
                  </span>
                </>
              )}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Student Count
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Live waiting totals per stop for your assigned bus route.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              void loadRoutes();
              void loadCounts(true);
            }}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 self-start rounded-xl border border-indigo-200 bg-white/90 px-4 py-2 text-sm font-semibold text-indigo-800 shadow-xs transition-all hover:border-indigo-300 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </header>
      </div>

      {/* Privacy notice */}
      <div className="rydo-tint-sky rydo-banner-enter flex items-start gap-2.5 rounded-2xl px-4 py-3 text-xs text-slate-700 shadow-xs">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-600 to-blue-600 text-white shadow-xs">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="leading-relaxed">
          <strong className="font-semibold text-slate-900">Privacy protected:</strong>{' '}
          only anonymous counts per stop are returned from the database. Student
          names, emails, and IDs are never shared with drivers.
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="rydo-banner-enter flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-xs"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      {migrationMissing && (
        <div className="rydo-tint-amber rydo-banner-enter rounded-2xl px-4 py-3.5 text-sm text-amber-950 shadow-xs">
          <p className="font-semibold">
            Anonymous stop-count RPC is not installed yet
          </p>
          <p className="mt-0.5 text-xs text-amber-900">
            Run{' '}
            <span className="font-mono">
              supabase/migrations/010_bus_trips_and_strict_rls.sql
            </span>{' '}
            in your Supabase SQL Editor to enable private per-stop counts and
            trip tracking.
          </p>
        </div>
      )}

      {/* Route & Time Window Controls */}
      <div className="rydo-tint-blue rydo-card-rise flex flex-col gap-3 rounded-2xl p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-1.5 sm:max-w-xs">
          <label
            htmlFor="count-route"
            className="text-xs font-semibold text-slate-700"
          >
            Route
          </label>
          {visibleRoutes.length > 0 ? (
            <select
              id="count-route"
              value={selectedRouteCode}
              onChange={(event) => setSelectedRouteCode(event.target.value)}
              className="min-h-[42px] rounded-xl border border-blue-200 bg-white/95 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20"
            >
              {visibleRoutes.map((route) => (
                <option key={route.code} value={route.code}>
                  {route.code} · {route.name}
                  {route.bus_number ? ` (${route.bus_number})` : ''}
                </option>
              ))}
            </select>
          ) : (
            <input
              id="count-route"
              type="text"
              value={manualRouteCode}
              onChange={(event) =>
                setManualRouteCode(event.target.value.toUpperCase())
              }
              placeholder="e.g., COLLEGE"
              className="min-h-[42px] rounded-xl border border-blue-200 bg-white/95 px-3 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20"
            />
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-slate-700">
            Time window
          </span>
          <div
            role="tablist"
            aria-label="Filter boarding counts by trip or time"
            className="flex flex-wrap items-center gap-1 rounded-xl border border-blue-200/70 bg-white/80 p-1"
          >
            {(
              [
                { value: 'trip', label: 'Current trip' },
                { value: '2h', label: 'Last 2 hrs' },
                { value: 'today', label: 'Today' },
                { value: 'all', label: 'All' },
              ] as const
            ).map((option) => {
              const active = timeWindow === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTimeWindow(option.value)}
                  className={`min-h-[34px] cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-gradient-to-r from-[#0b7e94] via-[#3b68d6] to-[#7c52d6] text-white shadow-sm'
                      : 'text-slate-600 hover:bg-blue-50 hover:text-slate-900'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Trip status context bar */}
      {timeWindow === 'trip' && !loading && !migrationMissing && (
        <div
          className={`rydo-banner-enter flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-xs shadow-xs ${
            activeTrip
              ? 'rydo-tint-mint text-emerald-950'
              : 'rydo-card text-slate-700'
          }`}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                activeTrip ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
              }`}
              aria-hidden="true"
            />
            <span>
              {activeTrip
                ? `Active trip started at ${new Date(activeTrip.started_at).toLocaleTimeString()}`
                : `No active trip right now for ${activeRouteCode || 'this route'}. Start a trip to receive new check-ins for this run.`}
            </span>
          </span>
          {!activeTrip && (
            <button
              type="button"
              onClick={() => setTimeWindow('today')}
              className="cursor-pointer font-semibold text-blue-700 hover:text-indigo-800 hover:underline whitespace-nowrap"
            >
              View today&apos;s counts
            </button>
          )}
        </div>
      )}

      {/* KPI Summary */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div
          className="rydo-tint-teal rydo-card-rise rydo-card-hover rounded-2xl p-5 shadow-xs"
          style={{ animationDelay: '40ms' }}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-800">
              Students Waiting
            </p>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-sm">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-indigo-500" aria-hidden="true" />
            ) : (
              totalWaiting
            )}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            Across route {activeRouteCode || '—'}
          </p>
        </div>

        <div
          className="rydo-tint-iris rydo-card-rise rydo-card-hover rounded-2xl p-5 shadow-xs"
          style={{ animationDelay: '90ms' }}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-iris-800">
              Active Stops
            </p>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-iris-500 to-iris-700 text-white shadow-sm">
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-iris-500" aria-hidden="true" />
            ) : (
              stopsWithStudents
            )}
          </p>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            of {stopSummaries.length} stop{stopSummaries.length === 1 ? '' : 's'}
          </p>
        </div>

        <div
          className="rydo-tint-amber rydo-card-rise rydo-card-hover rounded-2xl p-5 shadow-xs"
          style={{ animationDelay: '140ms' }}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
              Seat Occupancy
            </p>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-coral-600 text-white shadow-sm">
              <Bus className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-amber-600" aria-hidden="true" />
            ) : capacityPercent !== null ? (
              `${capacityPercent}%`
            ) : (
              '—'
            )}
          </p>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {activeRoute?.capacity
              ? `${totalWaiting} / ${activeRoute.capacity} seats`
              : 'No capacity set'}
          </p>
        </div>
      </section>

      {/* Stop Breakdown */}
      <section
        className="rydo-card rydo-card-rise rounded-2xl p-6"
        style={{ animationDelay: '180ms' }}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 via-blue-600 to-iris-600 text-white shadow-xs">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="text-base font-semibold text-slate-900">
              Waiting by Stop
            </h2>
          </div>
          {activeRoute?.name && (
            <span className="truncate text-xs font-medium text-slate-500">
              {activeRoute.name}
            </span>
          )}
        </div>

        {loading ? (
          <div className="mt-5 space-y-3" aria-busy="true">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="rydo-skeleton h-16 rounded-xl"
              />
            ))}
          </div>
        ) : stopSummaries.length === 0 ? (
          <div className="py-12 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-50 to-iris-50 text-indigo-600">
              <Bus className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              No waiting students for {activeRouteCode || 'this route'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              When students choose a stop and tap &ldquo;I&apos;m coming&rdquo;,
              anonymous stop counts will appear here in real time.
            </p>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-slate-200/75">
            {stopSummaries.map((stop) => {
              const barWidth =
                stop.waitingCount > 0
                  ? Math.max(8, Math.round((stop.waitingCount / maxStopCount) * 100))
                  : 0;

              return (
                <li
                  key={stop.stopOrder}
                  className="flex flex-col gap-3 rounded-xl px-2 py-4 transition-colors hover:bg-indigo-50/40 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums shadow-xs ${
                        stop.waitingCount > 0
                          ? 'bg-gradient-to-br from-indigo-500 via-blue-600 to-iris-600 text-white'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {stop.stopOrder === 0 ? 'P' : stop.stopOrder}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <MapPin
                          className={`h-3.5 w-3.5 shrink-0 ${
                            stop.waitingCount > 0 ? 'text-iris-600' : 'text-slate-400'
                          }`}
                          aria-hidden="true"
                        />
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {stop.stopName}
                        </p>
                      </div>
                      <div className="mt-2 h-2 w-full max-w-sm overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-blue-500 to-iris-500 transition-all duration-300"
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                      {stop.latestAt && (
                        <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                          Last check-in{' '}
                          {new Date(stop.latestAt).toLocaleTimeString()}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-baseline gap-1.5 pl-12 sm:pl-0 sm:text-right">
                    <span
                      className={`text-2xl font-bold tabular-nums ${
                        stop.waitingCount > 0
                          ? 'text-indigo-900'
                          : 'text-slate-400'
                      }`}
                    >
                      {stop.waitingCount}
                    </span>
                    <span className="text-xs font-medium text-slate-500">
                      {stop.waitingCount === 1 ? 'student' : 'students'}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
