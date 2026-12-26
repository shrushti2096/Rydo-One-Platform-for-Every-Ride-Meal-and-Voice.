import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bus,
  Loader2,
  MapPin,
  RefreshCw,
  Users,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface StudentCountProps {
  onBackToTrip?: () => void;
}

interface BusRouteRow {
  code: string;
  name: string;
  capacity?: number | null;
  active?: boolean | null;
}

interface BusStopRow {
  route_code: string;
  stop_order: number;
  name: string;
}

interface BoardingRequestRow {
  id?: string | number;
  route_code: string;
  stop_order: number;
  stop_name: string | null;
  student_id?: string | null;
  created_at?: string | null;
}

interface StopCountSummary {
  stopOrder: number;
  stopName: string;
  waitingCount: number;
  latestAt: string | null;
}

type TimeWindow = '2h' | 'today' | 'all';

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

function isMissingTableError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  return /could not find the table|does not exist|schema cache/i.test(
    error.message ?? ''
  );
}

function getWindowCutoffIso(windowKey: TimeWindow): string | null {
  if (windowKey === 'all') return null;
  if (windowKey === '2h') {
    return new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  }
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  return startOfToday.toISOString();
}

export default function StudentCount({ onBackToTrip }: StudentCountProps) {
  const [routes, setRoutes] = useState<BusRouteRow[]>([]);
  const [stops, setStops] = useState<BusStopRow[]>([]);
  const [requests, setRequests] = useState<BoardingRequestRow[]>([]);

  const [selectedRouteCode, setSelectedRouteCode] = useState<string>(
    () => readActiveTripRoute()
  );
  const [manualRouteCode, setManualRouteCode] = useState<string>(
    () => readActiveTripRoute() || 'COLLEGE'
  );
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('today');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tablesMissing, setTablesMissing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const activeRouteCode = (
    routes.length > 0 ? selectedRouteCode : manualRouteCode
  ).trim();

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

      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const cutoffIso = getWindowCutoffIso(timeWindow);

        let requestsQuery = supabase
          .from('boarding_requests')
          .select('id, route_code, stop_order, stop_name, student_id, created_at')
          .order('created_at', { ascending: false });

        if (cutoffIso) {
          requestsQuery = requestsQuery.gte('created_at', cutoffIso);
        }

        const [routesRes, stopsRes, requestsRes] = await Promise.all([
          supabase
            .from('bus_routes')
            .select('code, name, capacity, active')
            .eq('active', true)
            .order('code', { ascending: true }),
          supabase
            .from('bus_stops')
            .select('route_code, stop_order, name')
            .order('route_code', { ascending: true })
            .order('stop_order', { ascending: true }),
          requestsQuery,
        ]);

        const missingAny =
          isMissingTableError(routesRes.error) ||
          isMissingTableError(stopsRes.error) ||
          isMissingTableError(requestsRes.error);

        setTablesMissing(missingAny);

        if (
          !missingAny &&
          requestsRes.error &&
          requestsRes.error.code !== 'PGRST116'
        ) {
          setError(
            requestsRes.error.message ||
              'Could not load waiting student counts.'
          );
        }

        const nextRoutes = routesRes.error
          ? []
          : ((routesRes.data ?? []) as BusRouteRow[]);
        const nextStops = stopsRes.error
          ? []
          : ((stopsRes.data ?? []) as BusStopRow[]);
        const nextRequests = requestsRes.error
          ? []
          : ((requestsRes.data ?? []) as BoardingRequestRow[]);

        setRoutes(nextRoutes);
        setStops(nextStops);
        setRequests(nextRequests);
        setSelectedRouteCode((prev) => {
          if (prev && nextRoutes.some((r) => r.code === prev)) return prev;
          const activeTrip = readActiveTripRoute();
          if (activeTrip && nextRoutes.some((r) => r.code === activeTrip)) {
            return activeTrip;
          }
          return nextRoutes[0]?.code ?? prev;
        });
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
    [timeWindow]
  );

  useEffect(() => {
    void loadCounts(false);
  }, [loadCounts]);

  // Listen for new boarding intents live when boarding_requests exists.
  useEffect(() => {
    if (!isSupabaseConfigured || tablesMissing) return;

    const channel = supabase
      .channel('driver-boarding-counts')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'boarding_requests' },
        () => {
          void loadCounts(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadCounts, tablesMissing]);

  const activeRoute = useMemo(
    () => routes.find((r) => r.code === activeRouteCode) ?? null,
    [routes, activeRouteCode]
  );

  const stopSummaries = useMemo<StopCountSummary[]>(() => {
    const byOrder = new Map<
      number,
      {
        stopOrder: number;
        stopName: string;
        seenKeys: Set<string>;
        latestAt: string | null;
      }
    >();

    for (const stop of stops) {
      if (stop.route_code !== activeRouteCode) continue;
      byOrder.set(stop.stop_order, {
        stopOrder: stop.stop_order,
        stopName: stop.name,
        seenKeys: new Set<string>(),
        latestAt: null,
      });
    }

    requests.forEach((req, idx) => {
      if (req.route_code !== activeRouteCode) return;
      let entry = byOrder.get(req.stop_order);
      if (!entry) {
        entry = {
          stopOrder: req.stop_order,
          stopName: req.stop_name?.trim() || `Stop ${req.stop_order}`,
          seenKeys: new Set<string>(),
          latestAt: null,
        };
        byOrder.set(req.stop_order, entry);
      }

      const uniqueKey = req.student_id
        ? `student:${req.student_id}`
        : `req:${req.id ?? idx}`;
      entry.seenKeys.add(uniqueKey);

      if (req.created_at) {
        if (!entry.latestAt || req.created_at > entry.latestAt) {
          entry.latestAt = req.created_at;
        }
      }
    });

    return Array.from(byOrder.values())
      .sort((a, b) => a.stopOrder - b.stopOrder)
      .map((entry) => ({
        stopOrder: entry.stopOrder,
        stopName: entry.stopName,
        waitingCount: entry.seenKeys.size,
        latestAt: entry.latestAt,
      }));
  }, [stops, requests, activeRouteCode]);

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
    <div className="space-y-6">
      <div className="space-y-4 border-b border-slate-200 pb-6">
        {onBackToTrip && (
          <button
            type="button"
            onClick={onBackToTrip}
            className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Trip Control</span>
          </button>
        )}

        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              Driver
              {lastUpdated && (
                <>
                  <span className="mx-1.5 text-slate-400" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-normal normal-case tracking-normal text-slate-500 tabular-nums">
                    Updated {lastUpdated.toLocaleTimeString()}
                  </span>
                </>
              )}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
              Student Count
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              See how many students tapped &ldquo;I&apos;m coming&rdquo; at each
              stop along your route.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadCounts(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </header>
      </div>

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

      {tablesMissing && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-sm text-slate-700">
          <p className="font-medium text-slate-900">
            Waiting-student tables are not set up in Supabase yet
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            Run <span className="font-mono">supabase/migrations/001_tables.sql</span>{' '}
            and <span className="font-mono">002_security.sql</span> in your
            Supabase SQL Editor to store stops and live &ldquo;I&apos;m
            coming&rdquo; counts.
          </p>
        </div>
      )}

      {/* Route & Time Window Controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-1.5 sm:max-w-xs">
          <label
            htmlFor="count-route"
            className="text-xs font-medium text-slate-600"
          >
            Route
          </label>
          {routes.length > 0 ? (
            <select
              id="count-route"
              value={selectedRouteCode}
              onChange={(event) => setSelectedRouteCode(event.target.value)}
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            >
              {routes.map((route) => (
                <option key={route.code} value={route.code}>
                  {route.code} · {route.name}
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
              className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
            />
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-slate-600">
            Time window
          </span>
          <div
            role="tablist"
            aria-label="Filter boarding requests by time"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
          >
            {(
              [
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
                  className={`min-h-[34px] cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* KPI Summary */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Students Waiting</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              totalWaiting
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Across route {activeRouteCode || '—'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Active Stops</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : (
              stopsWithStudents
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            of {stopSummaries.length} stop{stopSummaries.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Seat Occupancy</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-hidden="true" />
            ) : capacityPercent !== null ? (
              `${capacityPercent}%`
            ) : (
              '—'
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {activeRoute?.capacity
              ? `${totalWaiting} / ${activeRoute.capacity} seats`
              : 'No capacity set'}
          </p>
        </div>
      </section>

      {/* Stop Breakdown */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-indigo-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">
              Waiting by Stop
            </h2>
          </div>
          {activeRoute?.name && (
            <span className="truncate text-xs text-slate-500">
              {activeRoute.name}
            </span>
          )}
        </div>

        {loading ? (
          <div className="mt-5 space-y-3" aria-busy="true">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-16 animate-pulse rounded-lg bg-slate-100"
              />
            ))}
          </div>
        ) : stopSummaries.length === 0 ? (
          <div className="py-12 text-center">
            <Bus className="mx-auto h-7 w-7 text-slate-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-slate-900">
              No waiting students for {activeRouteCode || 'this route'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              When students choose a stop and tap &ldquo;I&apos;m coming&rdquo;,
              the stop counts will appear here automatically.
            </p>
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-slate-200">
            {stopSummaries.map((stop) => {
              const barWidth =
                stop.waitingCount > 0
                  ? Math.max(8, Math.round((stop.waitingCount / maxStopCount) * 100))
                  : 0;

              return (
                <li
                  key={stop.stopOrder}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                        stop.waitingCount > 0
                          ? 'bg-indigo-700 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {stop.stopOrder}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <MapPin
                          className="h-3.5 w-3.5 shrink-0 text-slate-400"
                          aria-hidden="true"
                        />
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {stop.stopName}
                        </p>
                      </div>
                      <div className="mt-2 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-indigo-600 transition-all duration-300"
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

                  <div className="flex items-baseline gap-1.5 pl-11 sm:pl-0 sm:text-right">
                    <span
                      className={`text-2xl font-semibold tabular-nums ${
                        stop.waitingCount > 0
                          ? 'text-slate-900'
                          : 'text-slate-400'
                      }`}
                    >
                      {stop.waitingCount}
                    </span>
                    <span className="text-xs text-slate-500">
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
