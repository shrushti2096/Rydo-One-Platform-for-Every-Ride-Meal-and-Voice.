import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bus,
  CheckCircle2,
  Loader2,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import { BusMap, type BusStopPoint } from '../../components/BusMap';
import { useAuth } from '../../hooks/useAuth';
import {
  BUS_LOCATION_EVENT,
  BUS_TRIP_STOPPED_EVENT,
  getBusChannelName,
  isValidLatitude,
  isValidLongitude,
  type BusBroadcastLocation,
  type BusTripStoppedPayload,
} from '../../lib/busRealtime';
import { isSupabaseConfigured, supabase, supabaseConfig } from '../../lib/supabase';
import type { BusLocation } from '../../types';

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
  latitude: number;
  longitude: number;
}

interface BusLocationRow {
  route_code: string;
  latitude: number;
  longitude: number;
  updated_at?: string;
}

interface BoardingIntent {
  routeCode: string;
  stopOrder: number;
  stopName: string;
  savedAt: string;
  syncedToServer: boolean;
}

const STORAGE_KEY = 'smart-hostel-boarding-intent';

function readStoredIntent(): BoardingIntent | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BoardingIntent;
    if (
      typeof parsed?.routeCode === 'string' &&
      typeof parsed?.stopOrder === 'number' &&
      typeof parsed?.stopName === 'string'
    ) {
      return parsed;
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

function saveStoredIntent(intent: BoardingIntent | null) {
  try {
    if (intent) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(intent));
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage write errors.
  }
}

export default function LiveBus() {
  const { user } = useAuth();

  const [routes, setRoutes] = useState<BusRouteRow[]>([]);
  const [stops, setStops] = useState<BusStopPoint[]>([]);
  const [liveLocations, setLiveLocations] = useState<Record<string, BusLocation>>({});
  const [locationsSupported, setLocationsSupported] = useState<boolean>(true);
  const locationsSupportedRef = useRef(true);

  const [selectedRouteCode, setSelectedRouteCode] = useState<string>('');
  const [selectedStopOrder, setSelectedStopOrder] = useState<number | null>(null);
  const [confirmedIntent, setConfirmedIntent] = useState<BoardingIntent | null>(
    readStoredIntent
  );

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submittingIntent, setSubmittingIntent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  const fetchLiveLocations = useCallback(async () => {
    if (!locationsSupportedRef.current) return;
    const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
    const anonKey = supabaseConfig.anonKey;
    if (!baseUrl || !anonKey) return;

    try {
      const response = await fetch(
        `${baseUrl}/rest/v1/bus_locations?select=route_code,latitude,longitude,updated_at`,
        {
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
          },
        }
      );

      if (response.status === 404) {
        locationsSupportedRef.current = false;
        setLocationsSupported(false);
        return;
      }

      if (!response.ok) return;

      const data = (await response.json()) as BusLocationRow[];
      if (!Array.isArray(data)) return;

      const next: Record<string, BusLocation> = {};
      for (const row of data) {
        if (
          typeof row.route_code === 'string' &&
          typeof row.latitude === 'number' &&
          typeof row.longitude === 'number'
        ) {
          next[row.route_code] = {
            routeId: row.route_code,
            latitude: row.latitude,
            longitude: row.longitude,
            updatedAt: row.updated_at ?? new Date().toISOString(),
          };
        }
      }
      setLiveLocations(next);
    } catch {
      // Leave existing locations intact on transient polling errors.
    }
  }, []);

  const loadBusData = useCallback(
    async (isManualRefresh = false) => {
      const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
      const anonKey = supabaseConfig.anonKey;

      if (!baseUrl || !anonKey) {
        setError(
          'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
        );
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const headers = {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      };

      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const [routesRes, stopsRes] = await Promise.all([
          fetch(
            `${baseUrl}/rest/v1/bus_routes?select=code,name,capacity,active&active=eq.true&order=code.asc`,
            { headers }
          ),
          fetch(
            `${baseUrl}/rest/v1/bus_stops?select=route_code,stop_order,name,latitude,longitude&order=route_code.asc,stop_order.asc`,
            { headers }
          ),
        ]);

        let nextRoutes: BusRouteRow[] = [];
        if (routesRes.status !== 404) {
          if (!routesRes.ok) {
            throw new Error('Could not load bus routes from Supabase.');
          }
          const routesJson = (await routesRes.json()) as BusRouteRow[];
          nextRoutes = Array.isArray(routesJson) ? routesJson : [];
        }

        let nextStops: BusStopPoint[] = [];
        if (stopsRes.status !== 404) {
          if (!stopsRes.ok) {
            throw new Error('Could not load bus stops from Supabase.');
          }
          const stopsJson = (await stopsRes.json()) as BusStopRow[];
          nextStops = Array.isArray(stopsJson)
            ? stopsJson
                .filter(
                  (row) =>
                    typeof row.latitude === 'number' &&
                    typeof row.longitude === 'number'
                )
                .map((row) => ({
                  routeCode: row.route_code,
                  stopOrder: row.stop_order,
                  name: row.name,
                  latitude: row.latitude,
                  longitude: row.longitude,
                }))
            : [];
        }

        setRoutes(nextRoutes);
        setStops(nextStops);
        setSelectedRouteCode((prev) => {
          if (prev && nextRoutes.some((r) => r.code === prev)) return prev;
          return nextRoutes[0]?.code ?? '';
        });

        await fetchLiveLocations();
        setLastRefreshed(new Date());
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load bus tracking data.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fetchLiveLocations]
  );

  useEffect(() => {
    void loadBusData(false);
  }, [loadBusData]);

  // Poll live bus coordinates periodically as a fallback when the table exists.
  useEffect(() => {
    if (!locationsSupported) return;
    const timer = window.setInterval(() => {
      void fetchLiveLocations();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [fetchLiveLocations, locationsSupported]);

  // Subscribe to real-time driver GPS updates (broadcast + postgres_changes).
  useEffect(() => {
    if (!isSupabaseConfigured || !selectedRouteCode) return;

    const channel = supabase
      .channel(getBusChannelName(selectedRouteCode))
      .on('broadcast', { event: BUS_LOCATION_EVENT }, ({ payload }) => {
        const msg = payload as Partial<BusBroadcastLocation> | null;
        if (
          !msg ||
          msg.route_code !== selectedRouteCode ||
          !isValidLatitude(msg.latitude) ||
          !isValidLongitude(msg.longitude)
        ) {
          return;
        }
        const lat = msg.latitude;
        const lng = msg.longitude;
        setLiveLocations((prev) => ({
          ...prev,
          [selectedRouteCode]: {
            routeId: selectedRouteCode,
            latitude: lat,
            longitude: lng,
            updatedAt:
              typeof msg.updated_at === 'string'
                ? msg.updated_at
                : new Date().toISOString(),
          },
        }));
      })
      .on('broadcast', { event: BUS_TRIP_STOPPED_EVENT }, ({ payload }) => {
        const msg = payload as Partial<BusTripStoppedPayload> | null;
        if (!msg || msg.route_code !== selectedRouteCode) return;
        setLiveLocations((prev) => {
          const next = { ...prev };
          delete next[selectedRouteCode];
          return next;
        });
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bus_locations',
          filter: `route_code=eq.${selectedRouteCode}`,
        },
        (change) => {
          if (change.eventType === 'DELETE') {
            setLiveLocations((prev) => {
              const next = { ...prev };
              delete next[selectedRouteCode];
              return next;
            });
            return;
          }
          const row = change.new as Partial<BusLocationRow> | null;
          if (!row || !isValidLatitude(row.latitude) || !isValidLongitude(row.longitude)) {
            return;
          }
          const lat = row.latitude;
          const lng = row.longitude;
          setLiveLocations((prev) => ({
            ...prev,
            [selectedRouteCode]: {
              routeId: selectedRouteCode,
              latitude: lat,
              longitude: lng,
              updatedAt:
                typeof row.updated_at === 'string'
                  ? row.updated_at
                  : new Date().toISOString(),
            },
          }));
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [selectedRouteCode]);

  const routeStops = useMemo(
    () =>
      stops
        .filter((stop) => stop.routeCode === selectedRouteCode)
        .sort((a, b) => a.stopOrder - b.stopOrder),
    [stops, selectedRouteCode]
  );

  const activeRoute = useMemo(
    () => routes.find((r) => r.code === selectedRouteCode) ?? null,
    [routes, selectedRouteCode]
  );

  const activeBusLocation = selectedRouteCode
    ? liveLocations[selectedRouteCode] ?? null
    : null;

  const selectedStop = useMemo(
    () => routeStops.find((s) => s.stopOrder === selectedStopOrder) ?? null,
    [routeStops, selectedStopOrder]
  );

  const confirmedStopOrderForRoute =
    confirmedIntent && confirmedIntent.routeCode === selectedRouteCode
      ? confirmedIntent.stopOrder
      : null;

  function handleSelectRoute(routeCode: string) {
    setSelectedRouteCode(routeCode);
    setSelectedStopOrder(
      confirmedIntent && confirmedIntent.routeCode === routeCode
        ? confirmedIntent.stopOrder
        : null
    );
    setActionNotice(null);
  }

  function handleSelectStop(stop: BusStopPoint) {
    setSelectedStopOrder(stop.stopOrder);
    setActionNotice(null);
  }

  async function handleImComing() {
    if (!selectedStop || !selectedRouteCode) return;

    setSubmittingIntent(true);
    setActionNotice(null);

    const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
    const anonKey = supabaseConfig.anonKey;
    let syncedToServer = false;

    if (baseUrl && anonKey) {
      try {
        const response = await fetch(`${baseUrl}/rest/v1/boarding_requests`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: anonKey,
            Authorization: `Bearer ${anonKey}`,
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            route_code: selectedRouteCode,
            stop_order: selectedStop.stopOrder,
            stop_name: selectedStop.name,
            student_id: user?.id ?? null,
            student_email: user?.email ?? null,
          }),
        });
        if (response.ok) {
          syncedToServer = true;
        }
      } catch {
        syncedToServer = false;
      }
    }

    const nextIntent: BoardingIntent = {
      routeCode: selectedRouteCode,
      stopOrder: selectedStop.stopOrder,
      stopName: selectedStop.name,
      savedAt: new Date().toISOString(),
      syncedToServer,
    };

    setConfirmedIntent(nextIntent);
    saveStoredIntent(nextIntent);
    setActionNotice(
      syncedToServer
        ? `Sent to driver for ${selectedStop.name}.`
        : `Saved on this device for ${selectedStop.name}. Add the boarding_requests table in Supabase to notify drivers live.`
    );
    setSubmittingIntent(false);
  }

  function handleCancelIntent() {
    setConfirmedIntent(null);
    saveStoredIntent(null);
    setActionNotice(null);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Student Portal
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            Campus Shuttle
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Live Bus Map
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Pick your route, select a boarding stop, and tap &ldquo;I&apos;m
            coming&rdquo; before you head out.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadBusData(true)}
          disabled={loading || refreshing}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      )}

      {/* Route Selector */}
      {routes.length > 0 ? (
        <div
          role="tablist"
          aria-label="Select bus route"
          className="flex items-center gap-1.5 overflow-x-auto rounded-lg bg-slate-100 p-1"
        >
          {routes.map((route) => {
            const active = route.code === selectedRouteCode;
            return (
              <button
                key={route.code}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectRoute(route.code)}
                className={`min-h-[40px] rounded-md px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="font-mono text-xs tabular-nums">
                  {route.code}
                </span>
                <span className="mx-1.5 text-slate-400" aria-hidden="true">
                  ·
                </span>
                <span>{route.name}</span>
              </button>
            );
          })}
        </div>
      ) : !loading ? (
        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <label
            htmlFor="student-route-code"
            className="text-xs font-medium text-slate-700"
          >
            Track live route code
          </label>
          <input
            id="student-route-code"
            type="text"
            value={selectedRouteCode}
            onChange={(event) =>
              setSelectedRouteCode(event.target.value.trim().toUpperCase())
            }
            placeholder="e.g., COLLEGE"
            className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 sm:max-w-[200px]"
          />
        </div>
      ) : null}

      {/* Main 2-column Map + Stop Picker */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Map */}
        <section
          aria-label="Campus bus map"
          className="space-y-3 lg:col-span-8"
        >
          <BusMap
            stops={routeStops}
            selectedStopOrder={selectedStopOrder}
            confirmedStopOrder={confirmedStopOrderForRoute}
            location={activeBusLocation}
            routeCode={selectedRouteCode || undefined}
            onSelectStop={handleSelectStop}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                {activeBusLocation
                  ? `Live GPS updated ${new Date(activeBusLocation.updatedAt).toLocaleTimeString()}`
                  : 'Waiting for live driver GPS updates'}
              </span>
              {activeRoute?.capacity && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {activeRoute.capacity} seats
                  </span>
                </>
              )}
            </div>
            {lastRefreshed && (
              <span className="font-mono tabular-nums text-slate-500">
                Checked {lastRefreshed.toLocaleTimeString()}
              </span>
            )}
          </div>
        </section>

        {/* Stop Picker + I'm Coming */}
        <aside className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Stops
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Tap a stop here or on the map to select it.
              </p>
            </div>
            {routeStops.length > 0 && (
              <span className="font-mono text-xs tabular-nums text-slate-500">
                {routeStops.length} total
              </span>
            )}
          </div>

          <div className="mt-4">
            {loading ? (
              <div className="space-y-2.5" aria-busy="true">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-12 animate-pulse rounded-lg bg-slate-100"
                  />
                ))}
              </div>
            ) : routeStops.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 px-4 py-7 text-center">
                <Bus
                  className="mx-auto h-6 w-6 text-slate-400"
                  aria-hidden="true"
                />
                <p className="mt-2 text-sm font-medium text-slate-900">
                  No bus stops configured yet
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Apply <span className="font-mono">supabase/seed.sql</span> to
                  load sample routes and stops onto the map.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200">
                {routeStops.map((stop) => {
                  const isSelected = selectedStopOrder === stop.stopOrder;
                  const isConfirmed =
                    confirmedIntent?.routeCode === selectedRouteCode &&
                    confirmedIntent?.stopOrder === stop.stopOrder;

                  return (
                    <li key={`${stop.routeCode}-${stop.stopOrder}`}>
                      <button
                        type="button"
                        onClick={() => handleSelectStop(stop)}
                        className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-600 ${
                          isConfirmed
                            ? 'bg-emerald-50 text-emerald-900'
                            : isSelected
                              ? 'bg-indigo-50 text-indigo-900'
                              : 'text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                              isConfirmed
                                ? 'bg-emerald-600 text-white'
                                : isSelected
                                  ? 'bg-indigo-700 text-white'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {stop.stopOrder}
                          </span>
                          <span className="truncate text-sm font-medium">
                            {stop.name}
                          </span>
                        </div>
                        {isConfirmed ? (
                          <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                            Coming
                          </span>
                        ) : isSelected ? (
                          <span className="text-xs font-medium text-indigo-700 whitespace-nowrap shrink-0">
                            Selected
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <hr className="my-5 border-slate-200" />

          {/* "I'm coming" action */}
          {confirmedIntent &&
          confirmedIntent.routeCode === selectedRouteCode ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900">
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    You&apos;re marked as coming
                  </p>
                  <p className="mt-0.5 text-xs text-emerald-800">
                    Stop {confirmedIntent.stopOrder}
                    <span className="mx-1.5" aria-hidden="true">
                      ·
                    </span>
                    {confirmedIntent.stopName}
                  </p>
                </div>
              </div>

              {actionNotice && (
                <p className="text-xs leading-relaxed text-slate-600">
                  {actionNotice}
                </p>
              )}

              <button
                type="button"
                onClick={handleCancelIntent}
                className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2 text-xs text-slate-600">
                <MapPin
                  className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
                  aria-hidden="true"
                />
                <span>
                  {selectedStop
                    ? `Selected stop: ${selectedStop.stopOrder}. ${selectedStop.name}`
                    : 'Choose your stop above or on the map before tapping "I\'m coming".'}
                </span>
              </div>

              <button
                type="button"
                disabled={!selectedStop || submittingIntent}
                onClick={() => void handleImComing()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 whitespace-nowrap shrink-0"
              >
                {submittingIntent ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Sending...</span>
                  </>
                ) : (
                  <span>I&apos;m coming</span>
                )}
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
