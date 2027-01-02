import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  GraduationCap,
  Home,
  Loader2,
  LocateFixed,
  Radio,
  RefreshCw,
  Square,
  User,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { BusMap, type BusEndpoints, type BusStopPoint } from '../../components/BusMap';
import { useAuth } from '../../hooks/useAuth';
import {
  DEFAULT_COLLEGE_ADDRESS,
  DEFAULT_HOSTEL_ADDRESS,
  ETA_CLIENT_REFRESH_MS,
  GPS_UPDATE_INTERVAL_MS,
  getArrivalAlertTitle,
  getDepartureAlertTitle,
  getDirectionDestinationShort,
  getDirectionFromEndpoints,
  getDirectionLabel,
  getDirectionPathLabel,
  haversineMeters,
  isValidLatLng,
  isWithinArrivalRadius,
  type RouteEndpointKind,
  type TripDirection,
} from '../../lib/busEta';
import {
  BUS_BOARDING_CHANGED_EVENT,
  BUS_LOCATION_EVENT,
  BUS_TRIP_STOPPED_EVENT,
  getBusChannelName,
  type BusBroadcastLocation,
  type BusTripStoppedPayload,
} from '../../lib/busRealtime';
import { isMissingColumnError, isMissingTableError as isMissingTable } from '../../lib/complaints';
import { startLocationWatcher, type TrackedPosition } from '../../lib/nativeLocation';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { BusLocation } from '../../types';

interface DriverTripProps {
  onOpenStudentCount?: () => void;
  onOpenProfile?: () => void;
  onSignOut?: () => void;
}

interface BusRouteRow {
  code: string;
  name: string;
  capacity?: number | null;
  active?: boolean | null;
  bus_number?: string | null;
  driver_id?: string | null;
  driver_name?: string | null;
  college_name?: string | null;
  college_lat?: number | null;
  college_lng?: number | null;
  college_confirmed?: boolean | null;
  hostel_name?: string | null;
  hostel_lat?: number | null;
  hostel_lng?: number | null;
  hostel_confirmed?: boolean | null;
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
  tripId: string | null;
  startedAt: string;
  direction: TripDirection | null;
  driverId?: string | null;
}

type SharingStatus = 'idle' | 'acquiring' | 'sharing' | 'error';
type RealtimeStatus = 'offline' | 'connecting' | 'connected';

const ACTIVE_TRIP_STORAGE_KEY = 'smart-hostel-driver-active-trip';
const DB_UPSERT_INTERVAL_MS = GPS_UPDATE_INTERVAL_MS; // 6s (within 5–10s target)
const BROADCAST_INTERVAL_MS = 5000; // 5s

const BUS_SETUP_SQL = `-- Run /supabase/migrations/010_bus_trips_and_strict_rls.sql,
-- /supabase/migrations/014_bus_tracking_eta_push.sql,
-- and /supabase/migrations/018_fix_bus_locations_rls.sql in your Supabase SQL Editor.`;

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  return isMissingTable(error);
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
        tripId: typeof parsed.tripId === 'string' && parsed.tripId.trim() ? parsed.tripId.trim() : null,
        startedAt: parsed.startedAt,
        direction:
          parsed.direction === 'to_college' || parsed.direction === 'to_hostel'
            ? parsed.direction
            : null,
        driverId:
          typeof parsed.driverId === 'string' && parsed.driverId.trim()
            ? parsed.driverId.trim()
            : null,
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
  const [activeTripId, setActiveTripId] = useState<string | null>(
    initialTripRef.current?.tripId ?? null
  );
  const [tripDirection, setTripDirection] = useState<TripDirection | null>(
    initialTripRef.current?.direction ?? null
  );
  const [tripStartedAt, setTripStartedAt] = useState<string | null>(
    initialTripRef.current?.startedAt ?? null
  );
  const [startingDirection, setStartingDirection] = useState<TripDirection | null>(null);
  const startingTrip = startingDirection !== null;
  const [selectedSource, setSelectedSource] = useState<RouteEndpointKind | null>(null);
  const [selectedDestination, setSelectedDestination] = useState<RouteEndpointKind | null>(null);
  const [alertDispatchNotice, setAlertDispatchNotice] = useState<string | null>(null);
  const [totalStudentsComing, setTotalStudentsComing] = useState<number>(0);
  const [loadingComingCount, setLoadingComingCount] = useState<boolean>(false);
  const [comingCountSupported, setComingCountSupported] = useState<boolean>(true);
  const [tripsTableMissing, setTripsTableMissing] = useState(false);
  const [driverColMissing, setDriverColMissing] = useState(false);
  const [sharingStatus, setSharingStatus] = useState<SharingStatus>(
    initialTripRef.current ? 'acquiring' : 'idle'
  );
  const [gpsMode, setGpsMode] = useState<'capacitor-background' | 'browser-geolocation' | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [routeLine, setRouteLine] = useState<Array<[number, number]>>([]);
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

  const stopWatcherRef = useRef<(() => Promise<void>) | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const lastDbWriteRef = useRef<number>(0);
  const lastBroadcastRef = useRef<number>(0);
  const lastEtaRequestRef = useRef<number>(0);
  const dbLocationTableMissingRef = useRef<boolean>(false);
  const dbSyncBlockedRef = useRef<boolean>(false);
  const arrivalAlertSentTripRef = useRef<string | null>(null);

  const activeRouteCode = (
    routes.length > 0 ? selectedRouteCode : manualRouteCode
  ).trim();

  const isAdmin = ['admin', 'super_admin'].includes(
    (user?.role ?? '').toLowerCase()
  );
  const plannedDirection = useMemo(
    () => getDirectionFromEndpoints(selectedSource, selectedDestination),
    [selectedSource, selectedDestination]
  );

  const fetchComingCount = useCallback(
    async (routeCode: string, tripId: string | null) => {
      if (!isSupabaseConfigured || !routeCode || !tripId) {
        setTotalStudentsComing(0);
        return;
      }
      setLoadingComingCount(true);
      try {
        const { data, error: rpcErr } = await supabase.rpc('get_bus_stop_counts', {
          p_route_code: routeCode,
          p_trip_id: tripId,
          p_since: null,
        });
        if (rpcErr) {
          if (
            rpcErr.code === 'PGRST202' ||
            rpcErr.code === '42883' ||
            /get_bus_stop_counts/i.test(rpcErr.message ?? '')
          ) {
            setComingCountSupported(false);
          }
          return;
        }
        setComingCountSupported(true);
        const rows = (data ?? []) as Array<{ waiting_count?: number | string | null }>;
        const total = rows.reduce(
          (sum, row) => sum + (Number(row.waiting_count ?? 0) || 0),
          0
        );
        setTotalStudentsComing(total);
      } catch {
        // Keep last count on transient network error.
      } finally {
        setLoadingComingCount(false);
      }
    },
    []
  );

  // Keep the driver's live "Students coming" count synced during an active trip.
  useEffect(() => {
    if (!tripActive || !activeRouteCode || !activeTripId) {
      setTotalStudentsComing(0);
      return;
    }
    void fetchComingCount(activeRouteCode, activeTripId);
    const timer = window.setInterval(() => {
      void fetchComingCount(activeRouteCode, activeTripId);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [tripActive, activeRouteCode, activeTripId, fetchComingCount]);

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
      let nextRoutes: BusRouteRow[] = [];
      let lacksDriverCol = false;

      const fullEndpointsRes = await supabase
        .from('bus_routes')
        .select(
          'code, name, capacity, active, bus_number, driver_id, driver_name, college_name, college_lat, college_lng, college_confirmed, hostel_name, hostel_lat, hostel_lng, hostel_confirmed'
        )
        .eq('active', true)
        .order('code', { ascending: true });

      let routesErr = fullEndpointsRes.error;
      if (!fullEndpointsRes.error) {
        nextRoutes = (fullEndpointsRes.data ?? []) as BusRouteRow[];
      } else if (isMissingColumnError(fullEndpointsRes.error)) {
        const fullRoutesRes = await supabase
          .from('bus_routes')
          .select('code, name, capacity, active, bus_number, driver_id, driver_name')
          .eq('active', true)
          .order('code', { ascending: true });

        routesErr = fullRoutesRes.error;
        if (!fullRoutesRes.error) {
          nextRoutes = (fullRoutesRes.data ?? []) as BusRouteRow[];
        } else if (isMissingColumnError(fullRoutesRes.error)) {
          lacksDriverCol = true;
          const basicRes = await supabase
            .from('bus_routes')
            .select('code, name, capacity, active')
            .eq('active', true)
            .order('code', { ascending: true });
          routesErr = basicRes.error;
          nextRoutes = basicRes.error ? [] : ((basicRes.data ?? []) as BusRouteRow[]);
        }
      }

      const stopsRes = await supabase
        .from('bus_stops')
        .select('route_code, stop_order, name, latitude, longitude')
        .order('route_code', { ascending: true })
        .order('stop_order', { ascending: true });

      const missingRoutes = isMissingTableError(routesErr);
      const missingStops = isMissingTableError(stopsRes.error);

      setDriverColMissing(lacksDriverCol);

      if (missingRoutes || missingStops) {
        setBusTablesMissing(true);
        dbLocationTableMissingRef.current = false;
        setDbLocationTableMissing(false);
      } else {
        setBusTablesMissing(false);
        if (routesErr && routesErr.code !== 'PGRST116') {
          setRouteError(routesErr.message || 'Could not load bus routes.');
        }
      }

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
        const assigned = user?.id
          ? nextRoutes.find((r) => r.driver_id === user.id)
          : undefined;
        return assigned?.code ?? nextRoutes[0]?.code ?? '';
      });
    } catch {
      setRouteError(
        'Unable to reach Supabase right now. Check your connection and try again.'
      );
    } finally {
      setLoadingRoutes(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void loadRoutesAndStops();
  }, [loadRoutesAndStops]);

  // Monitor internet connectivity status for the driver.
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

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

  const canDriveSelectedRoute = useMemo(() => {
    if (isAdmin) return true;
    if (routes.length === 0 || driverColMissing) return true;
    if (!activeRoute) return false;
    return Boolean(user?.id && activeRoute.driver_id === user.id);
  }, [isAdmin, routes.length, driverColMissing, activeRoute, user?.id]);

  // If a resumed localStorage trip belongs to another user or an unassigned route, stop it
  // instead of spamming 403 Forbidden errors to bus_locations every 6 seconds.
  useEffect(() => {
    if (!tripActive || loadingRoutes || routes.length === 0 || driverColMissing) {
      return;
    }
    const storedDriverMismatch = Boolean(
      initialTripRef.current?.driverId &&
        user?.id &&
        initialTripRef.current.driverId !== user.id
    );
    if (storedDriverMismatch || !canDriveSelectedRoute) {
      initialTripRef.current = null;
      saveStoredTrip(null);
      dbSyncBlockedRef.current = false;
      setTripActive(false);
      setActiveTripId(null);
      setTripDirection(null);
      setTripStartedAt(null);
      setSharingStatus('idle');
      setDbSyncError(null);
      setGpsError(
        activeRouteCode
          ? `Your account is not assigned to route ${activeRouteCode}. Ask an Admin to assign you in Buses, Routes & Stops before going live.`
          : null
      );
    }
  }, [
    tripActive,
    loadingRoutes,
    routes.length,
    driverColMissing,
    canDriveSelectedRoute,
    user?.id,
    activeRouteCode,
  ]);

  const mapEndpoints = useMemo<BusEndpoints>(() => {
    if (!activeRoute) return {};
    return {
      college:
        typeof activeRoute.college_lat === 'number' &&
        typeof activeRoute.college_lng === 'number' &&
        isValidLatLng(activeRoute.college_lat, activeRoute.college_lng)
          ? {
              lat: activeRoute.college_lat,
              lng: activeRoute.college_lng,
              confirmed: Boolean(activeRoute.college_confirmed),
              label: activeRoute.college_name?.trim() || DEFAULT_COLLEGE_ADDRESS,
            }
          : null,
      hostel:
        typeof activeRoute.hostel_lat === 'number' &&
        typeof activeRoute.hostel_lng === 'number' &&
        isValidLatLng(activeRoute.hostel_lat, activeRoute.hostel_lng)
          ? {
              lat: activeRoute.hostel_lat,
              lng: activeRoute.hostel_lng,
              confirmed: Boolean(activeRoute.hostel_confirmed),
              label: activeRoute.hostel_name?.trim() || DEFAULT_HOSTEL_ADDRESS,
            }
          : null,
    };
  }, [activeRoute]);

  // Distance to destination & 100 m arrival suggestion
  const destinationDistanceMeters = useMemo(() => {
    if (!tripActive || !currentLocation || !tripDirection || !activeRoute) return null;
    const lat =
      tripDirection === 'to_college' ? activeRoute.college_lat : activeRoute.hostel_lat;
    const lng =
      tripDirection === 'to_college' ? activeRoute.college_lng : activeRoute.hostel_lng;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !isValidLatLng(lat, lng)) {
      return null;
    }
    return haversineMeters(currentLocation.latitude, currentLocation.longitude, lat, lng);
  }, [tripActive, currentLocation, tripDirection, activeRoute]);

  const suggestEndTrip = useMemo(() => {
    if (!tripActive || !currentLocation || !tripDirection || !activeRoute) return false;
    const lat =
      tripDirection === 'to_college' ? activeRoute.college_lat : activeRoute.hostel_lat;
    const lng =
      tripDirection === 'to_college' ? activeRoute.college_lng : activeRoute.hostel_lng;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !isValidLatLng(lat, lng)) {
      return false;
    }
    return isWithinArrivalRadius(currentLocation.latitude, currentLocation.longitude, lat, lng);
  }, [tripActive, currentLocation, tripDirection, activeRoute]);

  // Automatically emit the "Bus arrived" alert once when entering within 100 m of destination.
  useEffect(() => {
    if (!suggestEndTrip || !tripActive || !activeTripId || !isSupabaseConfigured) {
      return;
    }
    if (arrivalAlertSentTripRef.current === activeTripId) {
      return;
    }
    arrivalAlertSentTripRef.current = activeTripId;
    const arrivalTitle = getArrivalAlertTitle(tripDirection);
    supabase.functions
      .invoke('send-trip-push', {
        body: { tripId: activeTripId, eventType: 'arrived' },
      })
      .then(() => {
        setAlertDispatchNotice(
          `Arrival alert sent to Students, Bus Coordinator & Warden: "${arrivalTitle}".`
        );
      })
      .catch(() => {
        // DB trigger on End Trip still emits the arrival alert cleanly.
      });
  }, [suggestEndTrip, tripActive, activeTripId, tripDirection]);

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
    async (position: TrackedPosition, targetRoute: string, force = false) => {
      const { latitude, longitude, accuracy, speed, heading } = position;
      const timestampIso = new Date(position.timestamp || Date.now()).toISOString();
      const now = Date.now();

      setCurrentLocation({
        routeId: targetRoute,
        latitude,
        longitude,
        updatedAt: timestampIso,
      });
      setAccuracyMeters(accuracy !== null && Number.isFinite(accuracy) ? Math.round(accuracy) : null);
      setSpeedKmh(
        speed !== null && Number.isFinite(speed) && speed >= 0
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
        accuracy: accuracy !== null && Number.isFinite(accuracy) ? accuracy : null,
        speed: speed !== null && Number.isFinite(speed) ? speed : null,
        heading: heading !== null && Number.isFinite(heading) ? heading : null,
      };

      // Instant real-time broadcast to students watching this route (every 5s).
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

      // Persist latest coordinate in public.bus_locations every 6s (within 5–10s target).
      if (
        isSupabaseConfigured &&
        !dbLocationTableMissingRef.current &&
        !dbSyncBlockedRef.current &&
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
            } else if (
              error.code === '42501' ||
              /row-level security|permission denied|forbidden/i.test(
                error.message ?? ''
              )
            ) {
              // Stop spamming 403 every 6s until the driver restarts the trip after fixing assignment/RLS.
              dbSyncBlockedRef.current = true;
              setDbSyncError(
                `Permission denied saving GPS for route ${targetRoute}. Make sure this account is assigned to ${targetRoute} in Admin → Buses, Routes & Stops and that migration 018_fix_bus_locations_rls.sql has been run in Supabase.`
              );
            } else {
              setDbSyncError(
                error.message || 'Could not save live coordinates to bus_locations.'
              );
            }
          } else {
            dbSyncBlockedRef.current = false;
            setDbSyncError(null);
            setDbSavedAt(new Date());
            setUpdatesSent((prev) => prev + 1);

            // Trigger server-cached ETA calculation once per bus every ~45s
            // (Edge Function deduplicates across all callers to 40s TTL).
            if (force || now - lastEtaRequestRef.current >= ETA_CLIENT_REFRESH_MS) {
              lastEtaRequestRef.current = now;
              supabase.functions
                .invoke('compute-bus-eta', { body: { routeCode: targetRoute } })
                .then(({ data }) => {
                  const geom = data?.eta?.route_geometry;
                  if (Array.isArray(geom) && geom.length >= 2) {
                    setRouteLine(geom as Array<[number, number]>);
                  }
                })
                .catch(() => {
                  // Non-blocking; students also read cached/fallback ETA.
                });
            }
          }
        } catch {
          setDbSyncError('Network error while saving location to Supabase.');
        }
      }
    },
    []
  );

  // Manage Realtime channel, Capacitor/browser GPS watcher, and screen Wake Lock while trip is active.
  useEffect(() => {
    if (!tripActive || !activeRouteCode) {
      setRealtimeStatus('offline');
      return;
    }

    let cancelled = false;
    setSharingStatus('acquiring');
    setGpsError(null);
    lastDbWriteRef.current = 0;
    lastBroadcastRef.current = 0;
    lastEtaRequestRef.current = 0;

    if (isSupabaseConfigured) {
      setRealtimeStatus('connecting');
      const channel = supabase
        .channel(getBusChannelName(activeRouteCode), {
          config: { broadcast: { self: false } },
        })
        .on('broadcast', { event: BUS_BOARDING_CHANGED_EVENT }, () => {
          void fetchComingCount(activeRouteCode, activeTripId);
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

    void startLocationWatcher(
      (position) => {
        if (cancelled) return;
        void pushPosition(position, activeRouteCode);
      },
      (message) => {
        if (cancelled) return;
        setSharingStatus('error');
        setGpsError(
          isInEmbeddedFrame() && /denied/i.test(message)
            ? `${message} (If running in an embedded preview, open the app directly in a new tab.)`
            : message
        );
      }
    )
      .then((handle) => {
        if (cancelled) {
          void handle.stop();
          return;
        }
        stopWatcherRef.current = handle.stop;
        setGpsMode(handle.mode);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSharingStatus('error');
        setGpsError(
          err instanceof Error
            ? err.message
            : 'Could not start GPS tracking on this device.'
        );
      });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (stopWatcherRef.current) {
        void stopWatcherRef.current();
        stopWatcherRef.current = null;
      }
      if (channelRef.current) {
        void supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      setRealtimeStatus('offline');
      setGpsMode(null);
      void releaseWakeLock();
    };
  }, [
    tripActive,
    activeRouteCode,
    activeTripId,
    gpsRetryToken,
    pushPosition,
    requestWakeLock,
    releaseWakeLock,
    fetchComingCount,
  ]);

  async function handleStartTrip(direction: TripDirection) {
    if (!activeRouteCode) {
      setGpsError('Enter or select a bus route before starting the trip.');
      return;
    }

    if (!canDriveSelectedRoute) {
      setGpsError(
        `You are not assigned to route ${activeRouteCode}. Ask an Admin to assign you in Buses, Routes & Stops.`
      );
      return;
    }

    setStartingDirection(direction);
    setAlertDispatchNotice(null);
    setUpdatesSent(0);
    setDbSavedAt(null);
    setDbSyncError(null);
    setGpsError(null);
    setRouteLine([]);
    setTotalStudentsComing(0);
    setTripsTableMissing(false);
    dbLocationTableMissingRef.current = false;
    dbSyncBlockedRef.current = false;
    setDbLocationTableMissing(false);

    let tripId: string | null = null;
    let startedAt = new Date().toISOString();

    if (isSupabaseConfigured && !busTablesMissing && routes.length > 0) {
      try {
        let insertRes = await supabase
          .from('bus_trips')
          .insert({
            route_code: activeRouteCode,
            driver_id: user?.id ?? null,
            status: 'active',
            direction,
          })
          .select('id, started_at')
          .single();

        if (insertRes.error && isMissingColumnError(insertRes.error)) {
          insertRes = await supabase
            .from('bus_trips')
            .insert({
              route_code: activeRouteCode,
              driver_id: user?.id ?? null,
              status: 'active',
            })
            .select('id, started_at')
            .single();
        }

        const { data: insertedTrip, error: insertErr } = insertRes;

        if (!insertErr && insertedTrip) {
          tripId = String(insertedTrip.id);
          startedAt = String(insertedTrip.started_at || startedAt);
        } else if (isMissingTableError(insertErr)) {
          setTripsTableMissing(true);
        } else if (insertErr?.code === '23505') {
          const { data: existingTrip } = await supabase
            .from('bus_trips')
            .select('id, started_at')
            .eq('route_code', activeRouteCode)
            .eq('status', 'active')
            .maybeSingle();
          if (existingTrip) {
            tripId = String(existingTrip.id);
            startedAt = String(existingTrip.started_at || startedAt);
          }
        } else if (insertErr) {
          const msg = insertErr.message || 'Could not start trip.';
          setGpsError(
            insertErr.code === '42501' || /row-level security/i.test(msg)
              ? `Only the driver assigned to ${activeRouteCode} (or an Admin) can start this trip.`
              : msg
          );
          setStartingDirection(null);
          return;
        }
      } catch {
        setGpsError('Network error while starting trip. Check your connection and try again.');
        setStartingDirection(null);
        return;
      }
    }

    setActiveTripId(tripId);
    setTripDirection(direction);
    setTripStartedAt(startedAt);
    setTripActive(true);
    setSharingStatus('acquiring');
    setFollowLocation(true);
    saveStoredTrip({
      routeCode: activeRouteCode,
      tripId,
      startedAt,
      direction,
      driverId: user?.id ?? null,
    });

    // Notify all active students, bus coordinators & wardens (DB trigger emits in-app Realtime alert).
    arrivalAlertSentTripRef.current = null;
    const departureTitle = getDepartureAlertTitle(direction);
    if (tripId && isSupabaseConfigured) {
      void fetchComingCount(activeRouteCode, tripId);
      supabase.functions
        .invoke('send-trip-push', {
          body: { tripId, eventType: 'departed' },
        })
        .then(({ data, error: invokeErr }) => {
          if (invokeErr) {
            setAlertDispatchNotice(
              `In-app alert sent to Students, Bus Coordinator & Warden: "${departureTitle}". (Push alert could not be sent right now.)`
            );
            return;
          }
          if (data?.pushSkipped) {
            setAlertDispatchNotice(
              `In-app alert sent to Students, Bus Coordinator & Warden: "${departureTitle}".`
            );
          } else {
            const devices = Number(data?.totalDevicesTargeted ?? 0);
            const sentCount = Number(data?.sent ?? 0);
            setAlertDispatchNotice(
              devices > 0
                ? `Alert sent to Students, Bus Coordinator & Warden (${sentCount}/${devices} subscribed device${devices === 1 ? '' : 's'} notified): "${departureTitle}".`
                : `Live alert sent to Students, Bus Coordinator & Warden: "${departureTitle}".`
            );
          }
        })
        .catch(() => {
          setAlertDispatchNotice(
            `In-app alert sent to Students, Bus Coordinator & Warden: "${departureTitle}".`
          );
        });
    } else {
      setAlertDispatchNotice(
        `Live GPS started for ${getDirectionPathLabel(direction)}.`
      );
    }

    setStartingDirection(null);
  }

  function handleSelectSource(source: RouteEndpointKind) {
    setSelectedSource(source);
    // Auto-select opposite destination so drivers never get stuck on an invalid path.
    setSelectedDestination(source === 'college' ? 'hostel' : 'college');
    setGpsError(null);
  }

  function handleSelectDestination(destination: RouteEndpointKind) {
    setSelectedDestination(destination);
    if (selectedSource === destination) {
      setSelectedSource(destination === 'college' ? 'hostel' : 'college');
    }
    setGpsError(null);
  }

  async function handleStopTrip() {
    const routeToClear = activeRouteCode;
    const tripToEnd = activeTripId;
    setStopping(true);

    if (channelRef.current && routeToClear) {
      const stoppedPayload: BusTripStoppedPayload = {
        route_code: routeToClear,
        trip_id: tripToEnd,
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

    if (stopWatcherRef.current) {
      await stopWatcherRef.current();
      stopWatcherRef.current = null;
    }

    await releaseWakeLock();

    if (isSupabaseConfigured && routeToClear && !tripsTableMissing) {
      try {
        const endQuery = tripToEnd
          ? supabase
              .from('bus_trips')
              .update({ status: 'ended', ended_at: new Date().toISOString() })
              .eq('id', tripToEnd)
          : supabase
              .from('bus_trips')
              .update({ status: 'ended', ended_at: new Date().toISOString() })
              .eq('route_code', routeToClear)
              .eq('status', 'active');
        await endQuery;
        // Send Web Push arrival alert (server deduplicates atomically if already sent at 100 m).
        if (tripToEnd && arrivalAlertSentTripRef.current !== tripToEnd) {
          arrivalAlertSentTripRef.current = tripToEnd;
          await supabase.functions
            .invoke('send-trip-push', {
              body: { tripId: tripToEnd, eventType: 'arrived' },
            })
            .catch(() => {
              // In-app arrival alert is still emitted by the DB trigger on status='ended'.
            });
        }
      } catch {
        // Ignore trip update failure on stop; still clear local state.
      }
    }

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
    initialTripRef.current = null;
    dbSyncBlockedRef.current = false;
    arrivalAlertSentTripRef.current = null;
    setActiveTripId(null);
    setTripDirection(null);
    setTripActive(false);
    setTripStartedAt(null);
    setSharingStatus('idle');
    setGpsError(null);
    setDbSyncError(null);
    setAlertDispatchNotice(null);
    setTotalStudentsComing(0);
    setCurrentLocation(null);
    setRouteLine([]);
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
          description:
            'Students, Bus Coordinator & Warden watching this route see your live bus location.',
          dotClass: 'bg-emerald-500 animate-pulse',
          cardClass:
            'border-emerald-200/90 bg-gradient-to-br from-emerald-50/90 via-white to-indigo-50/40 text-emerald-950 shadow-sm',
          labelClass: 'text-emerald-800',
        };
      case 'acquiring':
        return {
          label: 'Starting GPS...',
          description: 'Waiting for your device to lock onto a GPS signal.',
          dotClass: 'bg-amber-500 animate-pulse',
          cardClass:
            'border-amber-200/90 bg-gradient-to-br from-amber-50/85 via-white to-amber-50/30 text-amber-950 shadow-sm',
          labelClass: 'text-amber-800',
        };
      case 'error':
        return {
          label: 'Location sharing paused',
          description: 'Could not read your device location.',
          dotClass: 'bg-rose-500',
          cardClass:
            'border-rose-200/90 bg-gradient-to-br from-rose-50/90 via-white to-rose-50/30 text-rose-950 shadow-sm',
          labelClass: 'text-rose-800',
        };
      case 'idle':
      default:
        return {
          label: 'Not sharing',
          description:
            'Select Source and Destination below to go live and notify Students, Bus Coordinator & Warden.',
          dotClass: 'bg-indigo-400',
          cardClass: 'rydo-tint-iris text-slate-900',
          labelClass: 'text-iris-800',
        };
    }
  }, [sharingStatus]);

  return (
    <div className="space-y-6">
      <header className="rydo-hero-surface flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-end sm:justify-between sm:p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-indigo-700">
            Driver Portal
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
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
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-white/90 px-3.5 py-2 text-sm font-semibold text-indigo-800 shadow-xs transition-all hover:border-indigo-300 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60 whitespace-nowrap shrink-0"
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
              className="rydo-btn-primary inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span>Student Count</span>
            </button>
          )}

          {onOpenProfile && (
            <button
              type="button"
              onClick={onOpenProfile}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-iris-200 bg-white/90 px-3.5 py-2 text-sm font-semibold text-iris-800 shadow-xs transition-all hover:border-iris-200 hover:bg-iris-50/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-iris-600 whitespace-nowrap shrink-0"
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
          className="rydo-banner-enter flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-xs"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{routeError}</span>
        </div>
      )}

      {busTablesMissing && (
        <div className="rydo-tint-amber rydo-banner-enter flex flex-col gap-3 rounded-2xl px-4 py-3.5 text-sm text-amber-950 shadow-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-semibold text-amber-950">
              Live streaming works now; database route tables are not created yet
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Students can still track your live route code via Realtime right
              away. To save routes, stops, and last-known coordinates in
              Supabase, run the setup SQL in your SQL Editor.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 self-start rounded-xl border border-amber-300 bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-amber-900 shadow-xs transition-colors hover:bg-white whitespace-nowrap shrink-0 sm:self-auto"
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
          <div className={`rydo-card-rise rounded-2xl border p-5 transition-all duration-300 ${statusMeta.cardClass}`}>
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
              <div className="mt-3 space-y-2.5 rounded-xl border border-rose-200 bg-white/95 px-3.5 py-3 text-xs text-rose-800 shadow-xs">
                <p>{gpsError}</p>
                {tripActive && (
                  <button
                    type="button"
                    onClick={() => setGpsRetryToken((n) => n + 1)}
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-gradient-to-r from-rose-500 to-rose-700 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:from-rose-600 hover:to-rose-800"
                  >
                    <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retry GPS</span>
                  </button>
                )}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-current/10 pt-3 text-xs">
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold ${
                  isOnline
                    ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                    : 'border-rose-200 bg-rose-50/90 text-rose-800'
                }`}
              >
                {isOnline ? (
                  <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Internet: {isOnline ? 'Online' : 'Offline'}</span>
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold ${
                  sharingStatus === 'sharing'
                    ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                    : sharingStatus === 'error'
                      ? 'border-rose-200 bg-rose-50/90 text-rose-800'
                      : 'border-indigo-200 bg-white/90 text-indigo-800'
                }`}
              >
                <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  GPS:{' '}
                  {sharingStatus === 'sharing'
                    ? gpsMode === 'capacitor-background'
                      ? 'Background active'
                      : 'Locked'
                    : sharingStatus === 'acquiring'
                      ? 'Searching...'
                      : sharingStatus === 'error'
                        ? 'Error'
                        : 'Idle'}
                </span>
              </span>
            </div>

            {suggestEndTrip && (
              <div
                role="status"
                className="rydo-banner-enter mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-300 bg-white/95 px-3.5 py-3 text-xs text-emerald-950 shadow-xs"
              >
                <span className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold">
                      Within 100 m of {getDirectionDestinationShort(tripDirection)}
                    </strong>
                    {destinationDistanceMeters !== null
                      ? ` (${Math.round(destinationDistanceMeters)} m away).`
                      : '.'}{' '}
                    Ready to end this trip?
                  </span>
                </span>
                <button
                  type="button"
                  disabled={stopping}
                  onClick={() => void handleStopTrip()}
                  className="inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                  <span>End Trip</span>
                </button>
              </div>
            )}

            {tripActive && (
              <div className="mt-4 space-y-3 border-t border-current/10 pt-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="opacity-65">Route path</p>
                    <p className="mt-0.5 font-semibold">
                      {getDirectionLabel(tripDirection)}
                    </p>
                  </div>
                  <div>
                    <p className="opacity-65">Students coming</p>
                    <p className="mt-0.5 flex items-center gap-1.5 font-semibold tabular-nums">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      {loadingComingCount && totalStudentsComing === 0 ? (
                        <span>Loading...</span>
                      ) : !comingCountSupported ? (
                        <span>Update SQL 017</span>
                      ) : (
                        <span>
                          {totalStudentsComing}{' '}
                          {totalStudentsComing === 1 ? 'student' : 'students'}
                        </span>
                      )}
                    </p>
                  </div>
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
                    <p className="opacity-65">GPS accuracy / speed</p>
                    <p className="mt-0.5 font-semibold tabular-nums">
                      {accuracyMeters !== null ? `±${accuracyMeters} m` : '—'}
                      {speedKmh !== null ? ` · ${speedKmh} km/h` : ''}
                    </p>
                  </div>
                </div>

                {onOpenStudentCount && (
                  <button
                    type="button"
                    onClick={onOpenStudentCount}
                    className="flex min-h-[38px] w-full cursor-pointer items-center justify-between rounded-xl border border-iris-200 bg-white/90 px-3.5 py-2 text-xs font-semibold text-iris-800 shadow-xs transition-colors hover:bg-iris-50"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Users className="h-3.5 w-3.5 text-iris-600" aria-hidden="true" />
                      <span>View live per-stop student count</span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-iris-600" aria-hidden="true" />
                  </button>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-current/10 pt-2.5 text-[11px] opacity-80">
                  <span>
                    Database sync (6s):{' '}
                    <strong className="font-semibold tabular-nums">
                      {dbLocationTableMissing || busTablesMissing
                        ? 'Realtime only'
                        : dbSyncError
                          ? 'Sync issue'
                          : dbSavedAt
                            ? `${updatesSent} saved`
                            : 'Waiting...'}
                    </strong>
                  </span>
                </div>
              </div>
            )}

            {alertDispatchNotice && (
              <div
                role="status"
                className="rydo-banner-enter mt-3 flex items-start gap-2 rounded-xl border border-indigo-200 bg-white/95 px-3.5 py-2.5 text-xs text-indigo-950 shadow-xs"
              >
                <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-700" aria-hidden="true" />
                <span>{alertDispatchNotice}</span>
              </div>
            )}

            {dbSyncError && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-white/95 px-3.5 py-2.5 text-xs text-amber-900">
                Database write failed ({dbSyncError}). Live broadcast still sends
                to students currently viewing this route.
              </p>
            )}
          </div>

          <div className="rydo-tint-blue rydo-card-rise space-y-4 rounded-2xl p-5 shadow-xs" style={{ animationDelay: '70ms' }}>
            <div className="space-y-1.5">
              <label
                htmlFor="driver-route"
                className="block text-sm font-medium text-slate-800"
              >
                Bus route
              </label>

              {loadingRoutes ? (
                <div className="flex min-h-[44px] items-center gap-2 rounded-xl border border-blue-200 bg-white/80 px-3.5 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
                  <span>Loading routes...</span>
                </div>
              ) : routes.length > 0 ? (
                <select
                  id="driver-route"
                  value={selectedRouteCode}
                  disabled={tripActive}
                  onChange={(event) => {
                    setSelectedRouteCode(event.target.value);
                    setGpsError(null);
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-blue-200 bg-white/95 px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600"
                >
                  {routes.map((route) => {
                    const isMine = Boolean(user?.id && route.driver_id === user.id);
                    const suffix = driverColMissing
                      ? ''
                      : isMine
                        ? ' · Assigned to you'
                        : route.driver_id
                          ? ` · Assigned to ${route.driver_name || 'another driver'}`
                          : ' · Unassigned';
                    return (
                      <option key={route.code} value={route.code}>
                        {route.code} · {route.name}
                        {route.bus_number ? ` (${route.bus_number})` : ''}
                        {suffix}
                      </option>
                    );
                  })}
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
                    className="min-h-[44px] w-full rounded-xl border border-blue-200 bg-white/95 px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20 disabled:bg-slate-100"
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
                className="flex min-h-[54px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-rose-700 px-5 py-3 text-base font-semibold text-white shadow-sm transition-all hover:from-rose-600 hover:to-rose-800 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {stopping ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Ending trip...</span>
                  </>
                ) : (
                  <>
                    <Square className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>End Trip</span>
                  </>
                )}
              </button>
            ) : (
              <>
                {!canDriveSelectedRoute && routes.length > 0 && (
                  <div
                    role="note"
                    className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
                  >
                    Only the assigned driver can start a trip and share live GPS for{' '}
                    <span className="font-mono font-semibold">{activeRouteCode}</span>. Ask an Admin to
                    assign you to this bus in Buses, Routes &amp; Stops.
                  </div>
                )}

                {tripsTableMissing && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/85 px-3.5 py-2.5 text-xs text-slate-700">
                    Run <span className="font-mono font-medium text-sky-700">014_bus_tracking_eta_push.sql</span> in Supabase
                    SQL Editor to enable directions, ETA caching, push alerts, and strict RLS.
                  </div>
                )}

                <div className="space-y-4">
                  {/* Step 1: Source */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      1. Select Source (Departing from)
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={!canDriveSelectedRoute || startingTrip}
                        onClick={() => handleSelectSource('college')}
                        className={`flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50 ${
                          selectedSource === 'college'
                            ? 'border-emerald-600 bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm'
                            : 'border-emerald-200 bg-white/90 text-emerald-800 hover:bg-emerald-50'
                        }`}
                      >
                        <GraduationCap className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>College</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canDriveSelectedRoute || startingTrip}
                        onClick={() => handleSelectSource('hostel')}
                        className={`flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-iris-600 disabled:cursor-not-allowed disabled:opacity-50 ${
                          selectedSource === 'hostel'
                            ? 'border-iris-600 bg-gradient-to-br from-iris-500 to-blue-700 text-white shadow-sm'
                            : 'border-iris-200 bg-white/90 text-iris-800 hover:bg-iris-50'
                        }`}
                      >
                        <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Hostel</span>
                      </button>
                    </div>
                  </div>

                  {/* Step 2: Destination */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      2. Select Destination (Heading to)
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={!selectedSource || !canDriveSelectedRoute || startingTrip}
                        onClick={() => handleSelectDestination('hostel')}
                        className={`flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-50 ${
                          selectedDestination === 'hostel'
                            ? 'border-amber-500 bg-gradient-to-br from-amber-500 to-coral-600 text-white shadow-sm'
                            : 'border-amber-200 bg-white/90 text-amber-800 hover:bg-amber-50'
                        }`}
                      >
                        <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Hostel</span>
                      </button>
                      <button
                        type="button"
                        disabled={!selectedSource || !canDriveSelectedRoute || startingTrip}
                        onClick={() => handleSelectDestination('college')}
                        className={`flex min-h-[54px] cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50 ${
                          selectedDestination === 'college'
                            ? 'border-indigo-600 bg-gradient-to-br from-indigo-500 to-blue-700 text-white shadow-sm'
                            : 'border-indigo-200 bg-white/90 text-indigo-800 hover:bg-indigo-50'
                        }`}
                      >
                        <GraduationCap className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>College</span>
                      </button>
                    </div>
                  </div>

                  {/* Departure alert preview */}
                  {plannedDirection && (
                    <div className="rydo-banner-enter rounded-xl border border-indigo-200/80 bg-gradient-to-r from-indigo-50/90 via-blue-50/60 to-emerald-50/50 px-3.5 py-3 text-xs text-indigo-950">
                      <p className="font-semibold">
                        Path: {getDirectionPathLabel(plannedDirection)}
                      </p>
                      <p className="mt-1 text-indigo-900">
                        Alert sent to Students, Bus Coordinator &amp; Warden:{' '}
                        <span className="font-medium">
                          &ldquo;{getDepartureAlertTitle(plannedDirection)}&rdquo;
                        </span>
                      </p>
                    </div>
                  )}

                  {/* Step 3: Go Live & Notify */}
                  <button
                    type="button"
                    disabled={
                      !activeRouteCode ||
                      !canDriveSelectedRoute ||
                      !plannedDirection ||
                      startingTrip
                    }
                    onClick={() => {
                      if (plannedDirection) {
                        void handleStartTrip(plannedDirection);
                      }
                    }}
                    className={`flex min-h-[58px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl px-5 py-3.5 text-base font-semibold text-white shadow-sm transition-all duration-200 hover:shadow-md active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none ${
                      plannedDirection === 'to_hostel'
                        ? 'bg-gradient-to-r from-emerald-500 to-indigo-600 hover:from-emerald-600 hover:to-indigo-700 focus-visible:outline-emerald-600'
                        : 'bg-gradient-to-r from-[#0b7e94] via-[#3b68d6] to-[#7c52d6] hover:from-[#09687c] hover:via-[#2d53b5] hover:to-[#633cb8] focus-visible:outline-blue-600'
                    }`}
                  >
                    {startingTrip ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                        <span>Going live &amp; notifying...</span>
                      </>
                    ) : plannedDirection ? (
                      <>
                        <Bell className="h-5 w-5" aria-hidden="true" />
                        <span>
                          Go Live · {getDirectionPathLabel(plannedDirection)}
                        </span>
                      </>
                    ) : (
                      <span>Select Source &amp; Destination</span>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={checkingOnce}
                    onClick={handleCheckGpsOnce}
                    className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-2 text-sm font-semibold text-sky-700 transition-colors hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:opacity-60"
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
              </>
            )}

            {currentLocation && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-blue-200/70 pt-3 text-xs text-slate-600">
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
            <p className="text-sm font-semibold text-slate-800">
              {activeRouteCode
                ? `Route ${activeRouteCode} preview`
                : 'Map preview'}
            </p>
            <button
              type="button"
              onClick={() => setFollowLocation((prev) => !prev)}
              className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold transition-colors ${
                followLocation
                  ? 'border-iris-200 bg-iris-50/90 text-iris-700'
                  : 'border-blue-200 bg-white/90 text-slate-700 hover:bg-blue-50/60'
              }`}
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{followLocation ? 'Following bus' : 'Follow bus'}</span>
            </button>
          </div>

          <BusMap
            stops={routeStops}
            endpoints={mapEndpoints}
            routeLine={routeLine}
            location={currentLocation}
            routeCode={activeRouteCode || undefined}
            followLocation={followLocation}
          />
        </section>
      </div>
    </div>
  );
}
