import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  AlertCircle,
  Check,
  Compass,
  Copy,
  Loader2,
  LocateFixed,
  Play,
  Radio,
  RefreshCw,
  Square,
  User,
  Users,
} from 'lucide-react';
import { BusMap, type BusStopPoint } from '../../components/BusMap';
import { useAuth } from '../../hooks/useAuth';
import {
  BUS_LOCATION_EVENT,
  BUS_TRIP_STOPPED_EVENT,
  getBusChannelName,
  type BusBroadcastLocation,
  type BusTripStoppedPayload,
} from '../../lib/busRealtime';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { BusLocation } from '../../types';

interface DriverTripProps {
  onOpenStudentCount?: () => void;
  onOpenProfile?: () => void;
  onOpenBoard?: () => void;
  onSignOut?: () => void;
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
  latitude: number;
  longitude: number;
}

interface StoredTrip {
  routeCode: string;
  startedAt: string;
}

type SharingStatus = 'idle' | 'acquiring' | 'sharing' | 'error';
type RealtimeStatus = 'offline' | 'connecting' | 'connected';

const ACTIVE_TRIP_STORAGE_KEY = 'smart-hostel-driver-active-trip';
const DB_UPSERT_INTERVAL_MS = 4000;
const BROADCAST_INTERVAL_MS = 1500;

const BUS_SETUP_SQL = `create table if not exists public.bus_routes (
  code text primary key,
  name text not null,
  capacity integer not null default 40 check (capacity > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.bus_stops (
  route_code text not null references public.bus_routes(code) on delete cascade,
  stop_order integer not null check (stop_order > 0),
  name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  primary key (route_code, stop_order)
);

create table if not exists public.bus_locations (
  route_code text primary key,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  updated_at timestamptz not null default now()
);

alter table public.bus_routes enable row level security;
alter table public.bus_stops enable row level security;
alter table public.bus_locations enable row level security;

drop policy if exists "bus_routes_select_all" on public.bus_routes;
create policy "bus_routes_select_all" on public.bus_routes for select to authenticated, anon using (true);

drop policy if exists "bus_stops_select_all" on public.bus_stops;
create policy "bus_stops_select_all" on public.bus_stops for select to authenticated, anon using (true);

drop policy if exists "bus_locations_select_all" on public.bus_locations;
create policy "bus_locations_select_all" on public.bus_locations for select to authenticated, anon using (true);

drop policy if exists "bus_locations_driver_write" on public.bus_locations;
create policy "bus_locations_driver_write" on public.bus_locations for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.role) in ('driver', 'admin')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.role) in ('driver', 'admin')));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bus_locations'
  ) then
    alter publication supabase_realtime add table public.bus_locations;
  end if;
end $$;`;

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  const msg = error.message ?? '';
  return /could not find the table|does not exist|schema cache/i.test(msg);
}

function isInEmbeddedFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function readStoredTrip(): StoredTrip | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_TRIP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTrip>;
    if (
      typeof parsed.routeCode === 'string' &&
      parsed.routeCode.trim() &&
      typeof parsed.startedAt === 'string'
    ) {
      return {
        routeCode: parsed.routeCode.trim(),
        startedAt: parsed.startedAt,
      };
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

function saveStoredTrip(trip: StoredTrip | null) {
  try {
    if (trip) {
      window.localStorage.setItem(ACTIVE_TRIP_STORAGE_KEY, JSON.stringify(trip));
    } else {
      window.localStorage.removeItem(ACTIVE_TRIP_STORAGE_KEY);
    }
  } catch {
    // Ignore storage write errors.
  }
}

function formatElapsed(startedAtIso: string | null, nowMs: number): string {
  if (!startedAtIso) return '00:00';
  const startMs = Date.parse(startedAtIso);
  if (Number.isNaN(startMs)) return '00:00';
  const totalSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

function mapGeolocationError(err: GeolocationPositionError): string {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      if (isInEmbeddedFrame()) {
        return 'Location access was blocked in this browser frame. Allow Location in your browser site settings (or open this app directly in a new tab), then tap Retry GPS.';
      }
      return 'Location permission was denied. Enable location access for this site in your browser settings, then tap Retry GPS.';
    case err.POSITION_UNAVAILABLE:
      return 'GPS position is currently unavailable. Move to an open area or check that device location services are turned on.';
    case err.TIMEOUT:
      return 'Timed out waiting for a GPS fix. Make sure location is enabled and tap Retry GPS.';
    default:
      return 'Could not read your device GPS position. Please try again.';
  }
}

export default function DriverTrip({
  onOpenStudentCount,
  onOpenProfile,
}: DriverTripProps) {
  const { user } = useAuth();

  const initialTripRef = useRef<StoredTrip | null>(readStoredTrip());

  const [routes, setRoutes] = useState<BusRouteRow[]>([]);
  const [stops, setStops] = useState<BusStopPoint[]>([]);
  const [loadingRoutes, setLoadingRoutes] = useState(true);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [busTablesMissing, setBusTablesMissing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const [selectedRouteCode, setSelectedRouteCode] = useState<string>(
    initialTripRef.current?.routeCode ?? ''
  );
  const [manualRouteCode, setManualRouteCode] = useState<string>(
    initialTripRef.current?.routeCode ?? 'COLLEGE'
  );

  const [tripActive, setTripActive] = useState<boolean>(
    Boolean(initialTripRef.current)
  );
  const [tripStartedAt, setTripStartedAt] = useState<string | null>(
    initialTripRef.current?.startedAt ?? null
  );
  const [sharingStatus, setSharingStatus] = useState<SharingStatus>(
    initialTripRef.current ? 'acquiring' : 'idle'
  );
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [dbSyncError, setDbSyncError] = useState<string | null>(null);
  const [dbLocationTableMissing, setDbLocationTableMissing] = useState(false);
  const [dbSavedAt, setDbSavedAt] = useState<Date | null>(null);
  const [realtimeStatus, setRealtimeStatus] =
    useState<RealtimeStatus>('offline');

  const [currentLocation, setCurrentLocation] = useState<BusLocation | null>(
    null
  );
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [speedKmh, setSpeedKmh] = useState<number | null>(null);
  const [updatesSent, setUpdatesSent] = useState(0);
  const [followLocation, setFollowLocation] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [checkingOnce, setCheckingOnce] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [gpsRetryToken, setGpsRetryToken] = useState(0);

  const watchIdRef = useRef<number | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const lastDbWriteRef = useRef<number>(0);
  const lastBroadcastRef = useRef<number>(0);
  const dbLocationTableMissingRef = useRef<boolean>(false);

  const activeRouteCode = (
    routes.length > 0 ? selectedRouteCode : manualRouteCode
  ).trim();

  const loadRoutesAndStops = useCallback(async () => {
    setRouteError(null);
    if (!isSupabaseConfigured) {
      setRouteError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      setLoadingRoutes(false);
      return;
    }

    setLoadingRoutes(true);
    try {
      const [routesRes, stopsRes] = await Promise.all([
        supabase
          .from('bus_routes')
          .select('code, name, capacity, active')
          .eq('active', true)
          .order('code', { ascending: true }),
        supabase
          .from('bus_stops')
          .select('route_code, stop_order, name, latitude, longitude')
          .order('route_code', { ascending: true })
          .order('stop_order', { ascending: true }),
      ]);

      const missingRoutes = isMissingTableError(routesRes.error);
      const missingStops = isMissingTableError(stopsRes.error);

      if (missingRoutes || missingStops) {
        setBusTablesMissing(true);
        dbLocationTableMissingRef.current = false;
        setDbLocationTableMissing(false);
      } else {
        setBusTablesMissing(false);
        if (routesRes.error && routesRes.error.code !== 'PGRST116') {
          setRouteError(routesRes.error.message || 'Could not load bus routes.');
        }
      }

      const nextRoutes: BusRouteRow[] = routesRes.error
        ? []
        : ((routesRes.data ?? []) as BusRouteRow[]);

      const nextStops: BusStopPoint[] = stopsRes.error
        ? []
        : ((stopsRes.data ?? []) as BusStopRow[])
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
            }));

      setRoutes(nextRoutes);
      setStops(nextStops);
      setSelectedRouteCode((prev) => {
        if (prev && nextRoutes.some((r) => r.code === prev)) return prev;
        return nextRoutes[0]?.code ?? '';
      });
    } catch {
      setRouteError(
        'Unable to reach Supabase right now. Check your connection and try again.'
      );
    } finally {
      setLoadingRoutes(false);
    }
  }, []);

  useEffect(() => {
    void loadRoutesAndStops();
  }, [loadRoutesAndStops]);

  // Listen for browser location permission changes so GPS auto-resumes once allowed.
  useEffect(() => {
    if (!('permissions' in navigator) || !navigator.permissions.query) {
      return;
    }
    let mounted = true;
    let permStatus: PermissionStatus | null = null;
    navigator.permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((status) => {
        if (!mounted) return;
        permStatus = status;
        status.onchange = () => {
          if (status.state === 'granted' && mounted) {
            setGpsError(null);
            setGpsRetryToken((n) => n + 1);
          }
        };
      })
      .catch(() => {
        // Ignore Permissions API errors on unsupported browsers.
      });

    return () => {
      mounted = false;
      if (permStatus) {
        permStatus.onchange = null;
      }
    };
  }, []);

  const routeStops = useMemo(
    () =>
      stops
        .filter((s) => s.routeCode === activeRouteCode)
        .sort((a, b) => a.stopOrder - b.stopOrder),
    [stops, activeRouteCode]
  );

  const activeRoute = useMemo(
    () => routes.find((r) => r.code === activeRouteCode) ?? null,
    [routes, activeRouteCode]
  );

  useEffect(() => {
    if (!tripActive || !tripStartedAt) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [tripActive, tripStartedAt]);

  const releaseWakeLock = useCallback(async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) {
      try {
        await lock.release();
      } catch {
        // Ignore wake lock release errors.
      }
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') {
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      sentinel.addEventListener('release', () => {
        if (wakeLockRef.current === sentinel) {
          wakeLockRef.current = null;
        }
      });
    } catch {
      // Wake lock is optional; ignore if denied or unsupported.
    }
  }, []);

  const pushPosition = useCallback(
    async (position: GeolocationPosition, targetRoute: string, force = false) => {
      const { latitude, longitude, accuracy, speed, heading } = position.coords;
      const timestampIso = new Date(position.timestamp || Date.now()).toISOString();
      const now = Date.now();

      setCurrentLocation({
        routeId: targetRoute,
        latitude,
        longitude,
        updatedAt: timestampIso,
      });
      setAccuracyMeters(Number.isFinite(accuracy) ? Math.round(accuracy) : null);
      setSpeedKmh(
        typeof speed === 'number' && Number.isFinite(speed) && speed >= 0
          ? Math.round(speed * 3.6)
          : null
      );
      setSharingStatus('sharing');
      setGpsError(null);

      const payload: BusBroadcastLocation = {
        route_code: targetRoute,
        latitude,
        longitude,
        updated_at: timestampIso,
        accuracy: Number.isFinite(accuracy) ? accuracy : null,
        speed: typeof speed === 'number' && Number.isFinite(speed) ? speed : null,
        heading:
          typeof heading === 'number' && Number.isFinite(heading) ? heading : null,
      };

      // Instant real-time broadcast to students watching this route.
      if (
        channelRef.current &&
        (force || now - lastBroadcastRef.current >= BROADCAST_INTERVAL_MS)
      ) {
        lastBroadcastRef.current = now;
        try {
          await channelRef.current.send({
            type: 'broadcast',
            event: BUS_LOCATION_EVENT,
            payload,
          });
        } catch {
          // Database upsert below still persists the latest fix.
        }
      }

      // Persist latest coordinate in public.bus_locations if the table exists.
      if (
        isSupabaseConfigured &&
        !dbLocationTableMissingRef.current &&
        (force || now - lastDbWriteRef.current >= DB_UPSERT_INTERVAL_MS)
      ) {
        lastDbWriteRef.current = now;
        try {
          const { error } = await supabase.from('bus_locations').upsert(
            {
              route_code: targetRoute,
              latitude,
              longitude,
              updated_at: timestampIso,
            },
            { onConflict: 'route_code' }
          );

          if (error) {
            if (isMissingTableError(error)) {
              dbLocationTableMissingRef.current = true;
              setDbLocationTableMissing(true);
              setDbSyncError(null);
            } else {
              setDbSyncError(
                error.message || 'Could not save live coordinates to bus_locations.'
              );
            }
          } else {
            setDbSyncError(null);
            setDbSavedAt(new Date());
            setUpdatesSent((prev) => prev + 1);
          }
        } catch {
          setDbSyncError('Network error while saving location to Supabase.');
        }
      }
    },
    []
  );

  // Manage Realtime channel, GPS watchPosition, and screen Wake Lock while trip is active.
  useEffect(() => {
    if (!tripActive || !activeRouteCode) {
      setRealtimeStatus('offline');
      return;
    }

    if (!('geolocation' in navigator)) {
      setSharingStatus('error');
      setGpsError('This browser does not support live GPS location tracking.');
      return;
    }

    let cancelled = false;
    setSharingStatus('acquiring');
    setGpsError(null);
    lastDbWriteRef.current = 0;
    lastBroadcastRef.current = 0;

    if (isSupabaseConfigured) {
      setRealtimeStatus('connecting');
      const channel = supabase.channel(getBusChannelName(activeRouteCode), {
        config: { broadcast: { self: false } },
      });
      channelRef.current = channel;
      channel.subscribe((status) => {
        if (cancelled) return;
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('connected');
        } else if (
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT' ||
          status === 'CLOSED'
        ) {
          setRealtimeStatus('offline');
        }
      });
    }

    void requestWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (cancelled) return;
        void pushPosition(position, activeRouteCode);
      },
      (err) => {
        if (cancelled) return;
        setSharingStatus('error');
        setGpsError(mapGeolocationError(err));
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    );
    watchIdRef.current = watchId;

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (channelRef.current) {
        void supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      setRealtimeStatus('offline');
      void releaseWakeLock();
    };
  }, [
    tripActive,
    activeRouteCode,
    gpsRetryToken,
    pushPosition,
    requestWakeLock,
    releaseWakeLock,
  ]);

  function handleStartTrip() {
    if (!activeRouteCode) {
      setGpsError('Enter or select a bus route before starting the trip.');
      return;
    }

    const startedAt = new Date().toISOString();
    setUpdatesSent(0);
    setDbSavedAt(null);
    setDbSyncError(null);
    setGpsError(null);
    dbLocationTableMissingRef.current = false;
    setDbLocationTableMissing(false);
    setTripStartedAt(startedAt);
    setTripActive(true);
    setSharingStatus('acquiring');
    setFollowLocation(true);
    saveStoredTrip({ routeCode: activeRouteCode, startedAt });
  }

  async function handleStopTrip() {
    const routeToClear = activeRouteCode;
    setStopping(true);

    if (channelRef.current && routeToClear) {
      const stoppedPayload: BusTripStoppedPayload = {
        route_code: routeToClear,
        stopped_at: new Date().toISOString(),
      };
      try {
        await channelRef.current.send({
          type: 'broadcast',
          event: BUS_TRIP_STOPPED_EVENT,
          payload: stoppedPayload,
        });
      } catch {
        // Ignore broadcast error while stopping.
      }
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    await releaseWakeLock();

    if (isSupabaseConfigured && routeToClear && !dbLocationTableMissingRef.current) {
      try {
        await supabase
          .from('bus_locations')
          .delete()
          .eq('route_code', routeToClear);
      } catch {
        // Ignore delete failure; trip still stops locally.
      }
    }

    saveStoredTrip(null);
    setTripActive(false);
    setTripStartedAt(null);
    setSharingStatus('idle');
    setGpsError(null);
    setCurrentLocation(null);
    setAccuracyMeters(null);
    setSpeedKmh(null);
    setStopping(false);
  }

  function handleCheckGpsOnce() {
    if (!('geolocation' in navigator)) {
      setGpsError('This browser does not support GPS location.');
      return;
    }
    setCheckingOnce(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        setCurrentLocation({
          routeId: activeRouteCode || 'preview',
          latitude,
          longitude,
          updatedAt: new Date(position.timestamp || Date.now()).toISOString(),
        });
        setAccuracyMeters(Number.isFinite(accuracy) ? Math.round(accuracy) : null);
        setCheckingOnce(false);
      },
      (err) => {
        setGpsError(mapGeolocationError(err));
        setCheckingOnce(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );
  }

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(BUS_SETUP_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      setCopiedSql(false);
    }
  }

  const statusMeta = useMemo(() => {
    switch (sharingStatus) {
      case 'sharing':
        return {
          label: 'Sharing live location',
          description: 'Students watching this route see your bus move in real time.',
          dotClass: 'bg-emerald-500 animate-pulse',
          cardClass: 'border-emerald-200 bg-emerald-50 text-emerald-950',
          labelClass: 'text-emerald-800',
        };
      case 'acquiring':
        return {
          label: 'Starting GPS...',
          description: 'Waiting for your device to lock onto a GPS signal.',
          dotClass: 'bg-amber-500 animate-pulse',
          cardClass: 'border-amber-200 bg-amber-50 text-amber-950',
          labelClass: 'text-amber-800',
        };
      case 'error':
        return {
          label: 'Location sharing paused',
          description: 'Could not read your device location.',
          dotClass: 'bg-rose-500',
          cardClass: 'border-rose-200 bg-rose-50 text-rose-950',
          labelClass: 'text-rose-800',
        };
      case 'idle':
      default:
        return {
          label: 'Not sharing',
          description: 'Start a trip to share your live GPS location with students.',
          dotClass: 'bg-slate-400',
          cardClass: 'border-slate-200 bg-white text-slate-900',
          labelClass: 'text-slate-700',
        };
    }
  }, [sharingStatus]);

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            Driver
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Trip Control
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {user ? `Signed in as ${user.fullName}. ` : ''}Start your trip to
            broadcast real-time bus coordinates to students.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadRoutesAndStops()}
            disabled={loadingRoutes}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${loadingRoutes ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh routes</span>
          </button>

          {onOpenStudentCount && (
            <button
              type="button"
              onClick={onOpenStudentCount}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span>Student Count</span>
            </button>
          )}

          {onOpenProfile && (
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <User className="h-4 w-4" aria-hidden="true" />
              <span>My Profile</span>
            </button>
          )}
        </div>
      </header>

      {routeError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{routeError}</span>
        </div>
      )}

      {busTablesMissing && (
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-sm text-slate-700 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-medium text-slate-900">
              Live streaming works now; database route tables are not created yet
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              Students can still track your live route code via Realtime right
              away. To save routes, stops, and last-known coordinates in
              Supabase, run the setup SQL in your SQL Editor.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 self-start rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 sm:self-auto"
          >
            {copiedSql ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>SQL copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy SQL setup</span>
              </>
            )}
          </button>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-12">
        <section className="space-y-4 lg:col-span-5">
          <div className={`rounded-xl border p-5 ${statusMeta.cardClass}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusMeta.dotClass}`}
                  aria-hidden="true"
                />
                <h2 className={`text-sm font-semibold ${statusMeta.labelClass}`}>
                  {statusMeta.label}
                </h2>
              </div>
              {tripActive && (
                <span className="font-mono text-sm font-semibold tabular-nums">
                  {formatElapsed(tripStartedAt, nowMs)}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-xs opacity-80">{statusMeta.description}</p>

            {gpsError && (
              <div className="mt-3 space-y-2.5 rounded-lg border border-rose-200 bg-white px-3.5 py-3 text-xs text-rose-800">
                <p>{gpsError}</p>
                {tripActive && (
                  <button
                    type="button"
                    onClick={() => setGpsRetryToken((n) => n + 1)}
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-md bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-800"
                  >
                    <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retry GPS</span>
                  </button>
                )}
              </div>
            )}

            {tripActive && (
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-current/10 pt-4 text-xs">
                <div>
                  <p className="opacity-65">Live stream</p>
                  <p className="mt-0.5 flex items-center gap-1.5 font-semibold">
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {realtimeStatus === 'connected'
                        ? 'Connected'
                        : realtimeStatus === 'connecting'
                          ? 'Connecting...'
                          : 'Offline'}
                    </span>
                  </p>
                </div>
                <div>
                  <p className="opacity-65">Database sync</p>
                  <p className="mt-0.5 font-semibold tabular-nums">
                    {dbLocationTableMissing || busTablesMissing
                      ? 'Realtime only'
                      : dbSyncError
                        ? 'Sync issue'
                        : dbSavedAt
                          ? `${updatesSent} saved`
                          : 'Waiting...'}
                  </p>
                </div>
                <div>
                  <p className="opacity-65">GPS accuracy</p>
                  <p className="mt-0.5 font-semibold tabular-nums">
                    {accuracyMeters !== null ? `±${accuracyMeters} m` : '—'}
                  </p>
                </div>
                <div>
                  <p className="opacity-65">Speed</p>
                  <p className="mt-0.5 font-semibold tabular-nums">
                    {speedKmh !== null ? `${speedKmh} km/h` : '—'}
                  </p>
                </div>
              </div>
            )}

            {dbSyncError && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-amber-900">
                Database write failed ({dbSyncError}). Live broadcast still sends
                to students currently viewing this route.
              </p>
            )}
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div className="space-y-1.5">
              <label
                htmlFor="driver-route"
                className="block text-sm font-medium text-slate-800"
              >
                Bus route
              </label>

              {loadingRoutes ? (
                <div className="flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Loading routes...</span>
                </div>
              ) : routes.length > 0 ? (
                <select
                  id="driver-route"
                  value={selectedRouteCode}
                  disabled={tripActive}
                  onChange={(event) => setSelectedRouteCode(event.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600"
                >
                  {routes.map((route) => (
                    <option key={route.code} value={route.code}>
                      {route.code} · {route.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="space-y-1.5">
                  <input
                    id="driver-route"
                    type="text"
                    disabled={tripActive}
                    value={manualRouteCode}
                    onChange={(event) =>
                      setManualRouteCode(event.target.value.toUpperCase())
                    }
                    placeholder="e.g., COLLEGE"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />
                  <p className="text-xs text-slate-500">
                    Share this exact route code (for example,{' '}
                    <span className="font-mono font-medium">
                      {activeRouteCode || 'COLLEGE'}
                    </span>
                    ) with students on the Live Bus Map.
                  </p>
                </div>
              )}

              {activeRoute?.capacity ? (
                <p className="text-xs text-slate-500 tabular-nums">
                  {activeRoute.capacity} seats · {routeStops.length} stop
                  {routeStops.length === 1 ? '' : 's'}
                </p>
              ) : null}
            </div>

            {tripActive ? (
              <button
                type="button"
                disabled={stopping}
                onClick={() => void handleStopTrip()}
                className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg bg-rose-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:bg-rose-400"
              >
                {stopping ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Stopping trip...</span>
                  </>
                ) : (
                  <>
                    <Square className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>Stop Trip</span>
                  </>
                )}
              </button>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={!activeRouteCode}
                  onClick={handleStartTrip}
                  className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>Start Trip</span>
                </button>

                <button
                  type="button"
                  disabled={checkingOnce}
                  onClick={handleCheckGpsOnce}
                  className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60"
                >
                  {checkingOnce ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Checking GPS...</span>
                    </>
                  ) : (
                    <>
                      <LocateFixed className="h-4 w-4" aria-hidden="true" />
                      <span>Check my GPS location</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {currentLocation && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-xs text-slate-600">
                <span className="font-mono tabular-nums">
                  {currentLocation.latitude.toFixed(5)},{' '}
                  {currentLocation.longitude.toFixed(5)}
                </span>
                <span className="tabular-nums text-slate-500">
                  {new Date(currentLocation.updatedAt).toLocaleTimeString()}
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="space-y-3 lg:col-span-7" aria-label="Driver live map">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-slate-800">
              {activeRouteCode
                ? `Route ${activeRouteCode} preview`
                : 'Map preview'}
            </p>
            <button
              type="button"
              onClick={() => setFollowLocation((prev) => !prev)}
              className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                followLocation
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{followLocation ? 'Following bus' : 'Follow bus'}</span>
            </button>
          </div>

          <BusMap
            stops={routeStops}
            location={currentLocation}
            routeCode={activeRouteCode || undefined}
            followLocation={followLocation}
          />
        </section>
      </div>
    </div>
  );
}
