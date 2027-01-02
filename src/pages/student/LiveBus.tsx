import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import {
  AlertCircle,
  Bell,
  BellOff,
  Bus,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { BusMap, type BusEndpoints, type BusStopPoint } from '../../components/BusMap';
import { useAuth } from '../../hooks/useAuth';
import {
  DEFAULT_COLLEGE_ADDRESS,
  DEFAULT_HOSTEL_ADDRESS,
  ETA_CLIENT_REFRESH_MS,
  estimateRoughTrip,
  formatDistanceKm,
  formatDurationShort,
  formatRelativeAge,
  formatTimeIst,
  getDirectionDestinationShort,
  getDirectionLabel,
  getDirectionPathLabel,
  isLocationDelayed,
  isValidLatLng,
  type CachedBusEta,
  type StopEtaEntry,
  type TripDirection,
} from '../../lib/busEta';
import {
  BUS_BOARDING_CHANGED_EVENT,
  BUS_LOCATION_EVENT,
  BUS_TRIP_STOPPED_EVENT,
  getBusChannelName,
  isValidLatitude,
  isValidLongitude,
  type BusBoardingChangedPayload,
  type BusBroadcastLocation,
  type BusTripStoppedPayload,
} from '../../lib/busRealtime';
import { isMissingColumnError, isMissingTableError } from '../../lib/complaints';
import {
  disableBusPushNotifications,
  enableBusPushNotifications,
  isAlreadySubscribedToPush,
  isWebPushSupported,
} from '../../lib/push';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import type { BusLocation } from '../../types';

interface BusRouteRow {
  code: string;
  name: string;
  capacity?: number | null;
  active?: boolean | null;
  bus_number?: string | null;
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

interface BusLocationRow {
  route_code: string;
  latitude: number;
  longitude: number;
  updated_at?: string;
}

interface ActiveTripRow {
  id: string;
  route_code: string;
  status: string;
  started_at: string;
  direction?: TripDirection | null;
}

interface RawEtaCacheRow {
  route_code: string;
  trip_id?: string | null;
  direction?: string | null;
  distance_m?: number | null;
  duration_s?: number | null;
  eta_at?: string | null;
  stop_etas?: Record<string, StopEtaEntry> | null;
  route_geometry?: Array<[number, number]> | null;
  source?: string | null;
  note?: string | null;
  computed_at?: string | null;
}

interface TripAlertBanner {
  id: string;
  eventType: 'departed' | 'arrived';
  title: string;
  body: string;
  createdAt: string;
}

interface BoardingIntent {
  id?: string | null;
  tripId: string | null;
  routeCode: string;
  stopOrder: number;
  stopName: string;
  savedAt: string;
}

function mapEtaCacheRow(row: RawEtaCacheRow): CachedBusEta {
  return {
    routeCode: row.route_code,
    tripId: row.trip_id ?? null,
    direction:
      row.direction === 'to_college' || row.direction === 'to_hostel'
        ? row.direction
        : null,
    distanceM: typeof row.distance_m === 'number' ? row.distance_m : 0,
    durationS: typeof row.duration_s === 'number' ? row.duration_s : 0,
    etaAt: row.eta_at ?? null,
    stopEtas:
      row.stop_etas && typeof row.stop_etas === 'object' ? row.stop_etas : {},
    routeGeometry: Array.isArray(row.route_geometry) ? row.route_geometry : [],
    source: row.source === 'ors' ? 'ors' : 'estimate',
    note: row.note ?? null,
    computedAt: row.computed_at ?? new Date().toISOString(),
  };
}

export default function LiveBus() {
  const { user } = useAuth();
  const normalizedRole = (user?.role ?? 'student').toLowerCase();
  const isStudent = normalizedRole === 'student';
  const portalLabel =
    normalizedRole === 'coordinator'
      ? 'Bus Coordinator Portal'
      : normalizedRole === 'warden'
        ? 'Warden Portal'
        : 'Student Portal';

  const [routes, setRoutes] = useState<BusRouteRow[]>([]);
  const [stops, setStops] = useState<BusStopPoint[]>([]);
  const [liveLocations, setLiveLocations] = useState<Record<string, BusLocation>>({});
  const [activeTrip, setActiveTrip] = useState<ActiveTripRow | null>(null);
  const [cachedEta, setCachedEta] = useState<CachedBusEta | null>(null);
  const [tripsTableMissing, setTripsTableMissing] = useState(false);

  const [selectedRouteCode, setSelectedRouteCode] = useState<string>('');
  const [selectedStopOrder, setSelectedStopOrder] = useState<number | null>(null);
  const [confirmedIntent, setConfirmedIntent] = useState<BoardingIntent | null>(null);
  const [stopCounts, setStopCounts] = useState<Record<number, number>>({});
  const [totalStudentsComing, setTotalStudentsComing] = useState<number>(0);
  const [countsUnavailable, setCountsUnavailable] = useState(false);

  const [tripAlert, setTripAlert] = useState<TripAlertBanner | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingTrip, setLoadingTrip] = useState(false);
  const [submittingIntent, setSubmittingIntent] = useState(false);
  const [cancellingIntent, setCancellingIntent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const activeTripIdRef = useRef<string | null>(null);
  const locationsSupportedRef = useRef(true);
  const etaTableSupportedRef = useRef(true);
  const lastEtaInvokeRef = useRef<number>(0);

  useEffect(() => {
    activeTripIdRef.current = activeTrip?.id ?? null;
  }, [activeTrip?.id]);

  const fetchLiveLocations = useCallback(async () => {
    if (!isSupabaseConfigured || !locationsSupportedRef.current) return;
    try {
      const { data, error: locErr } = await supabase
        .from('bus_locations')
        .select('route_code, latitude, longitude, updated_at');

      if (locErr) {
        if (isMissingTableError(locErr)) {
          locationsSupportedRef.current = false;
        }
        return;
      }

      const next: Record<string, BusLocation> = {};
      for (const row of (data ?? []) as BusLocationRow[]) {
        if (
          typeof row.route_code === 'string' &&
          isValidLatitude(row.latitude) &&
          isValidLongitude(row.longitude)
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
      // Leave existing locations intact on transient errors.
    }
  }, []);

  const fetchCachedEta = useCallback(async (routeCode: string) => {
    if (!isSupabaseConfigured || !routeCode || !etaTableSupportedRef.current) {
      setCachedEta(null);
      return;
    }
    try {
      const { data, error: etaErr } = await supabase
        .from('bus_eta_cache')
        .select(
          'route_code, trip_id, direction, distance_m, duration_s, eta_at, stop_etas, route_geometry, source, note, computed_at'
        )
        .eq('route_code', routeCode)
        .maybeSingle();

      if (etaErr) {
        if (isMissingTableError(etaErr)) {
          etaTableSupportedRef.current = false;
        }
        return;
      }
      setCachedEta(data ? mapEtaCacheRow(data as RawEtaCacheRow) : null);
    } catch {
      // Keep existing cached ETA on transient failures.
    }
  }, []);

  const fetchStopCounts = useCallback(
    async (routeCode: string, tripId: string | null) => {
      if (!isSupabaseConfigured || !routeCode || !tripId) {
        setStopCounts({});
        setTotalStudentsComing(0);
        return;
      }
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
            /not authorized|get_bus_stop_counts/i.test(rpcErr.message ?? '')
          ) {
            setCountsUnavailable(true);
          }
          return;
        }
        setCountsUnavailable(false);
        const rows = (data ?? []) as Array<{
          stop_order?: number | string | null;
          waiting_count?: number | string | null;
        }>;
        const nextMap: Record<number, number> = {};
        let total = 0;
        for (const row of rows) {
          const order = Number(row.stop_order);
          const count = Number(row.waiting_count ?? 0) || 0;
          if (Number.isFinite(order)) {
            nextMap[order] = count;
          }
          total += count;
        }
        setStopCounts(nextMap);
        setTotalStudentsComing(total);
      } catch {
        // Keep last visible count on transient network error.
      }
    },
    []
  );

  const fetchActiveTripAndCheckIn = useCallback(
    async (routeCode: string) => {
      if (!isSupabaseConfigured || !routeCode) {
        setActiveTrip(null);
        setConfirmedIntent(null);
        setCachedEta(null);
        setStopCounts({});
        setTotalStudentsComing(0);
        return;
      }

      setLoadingTrip(true);
      try {
        let tripRes = await supabase
          .from('bus_trips')
          .select('id, route_code, status, started_at, direction')
          .eq('route_code', routeCode)
          .eq('status', 'active')
          .maybeSingle();

        if (tripRes.error && isMissingColumnError(tripRes.error)) {
          tripRes = await supabase
            .from('bus_trips')
            .select('id, route_code, status, started_at')
            .eq('route_code', routeCode)
            .eq('status', 'active')
            .maybeSingle();
        }

        if (isMissingTableError(tripRes.error)) {
          setTripsTableMissing(true);
          setActiveTrip(null);
          setConfirmedIntent(null);
          setCachedEta(null);
          return;
        }

        setTripsTableMissing(false);
        const currentTrip = tripRes.error ? null : ((tripRes.data as ActiveTripRow | null) ?? null);
        setActiveTrip(currentTrip);

        if (!currentTrip) {
          setConfirmedIntent(null);
          setCachedEta(null);
          setStopCounts({});
          setTotalStudentsComing(0);
          return;
        }

        await Promise.all([
          fetchCachedEta(routeCode),
          fetchStopCounts(routeCode, currentTrip.id),
        ]);

        if (!user?.id || !isStudent) {
          setConfirmedIntent(null);
          return;
        }

        // Check if this signed-in student already tapped "I'm coming" on THIS trip.
        const reqRes = await supabase
          .from('boarding_requests')
          .select('id, trip_id, route_code, stop_order, stop_name, created_at')
          .eq('trip_id', currentTrip.id)
          .eq('student_id', user.id)
          .maybeSingle();

        if (!reqRes.error && reqRes.data) {
          setConfirmedIntent({
            id: String(reqRes.data.id),
            tripId: currentTrip.id,
            routeCode: String(reqRes.data.route_code),
            stopOrder: Number(reqRes.data.stop_order),
            stopName: String(reqRes.data.stop_name),
            savedAt: String(reqRes.data.created_at ?? new Date().toISOString()),
          });
          setSelectedStopOrder(Number(reqRes.data.stop_order));
        } else {
          setConfirmedIntent(null);
        }
      } catch {
        // Keep current state on transient network failure.
      } finally {
        setLoadingTrip(false);
      }
    },
    [user?.id, isStudent, fetchCachedEta, fetchStopCounts]
  );

  const loadBusData = useCallback(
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
        let nextRoutes: BusRouteRow[] = [];
        const fullEndpointsRes = await supabase
          .from('bus_routes')
          .select(
            'code, name, capacity, active, bus_number, driver_name, college_name, college_lat, college_lng, college_confirmed, hostel_name, hostel_lat, hostel_lng, hostel_confirmed'
          )
          .eq('active', true)
          .order('code', { ascending: true });

        if (!fullEndpointsRes.error) {
          nextRoutes = (fullEndpointsRes.data ?? []) as BusRouteRow[];
        } else if (isMissingColumnError(fullEndpointsRes.error)) {
          const fullRoutesRes = await supabase
            .from('bus_routes')
            .select('code, name, capacity, active, bus_number, driver_name')
            .eq('active', true)
            .order('code', { ascending: true });

          if (!fullRoutesRes.error) {
            nextRoutes = (fullRoutesRes.data ?? []) as BusRouteRow[];
          } else if (isMissingColumnError(fullRoutesRes.error)) {
            const basicRes = await supabase
              .from('bus_routes')
              .select('code, name, capacity, active')
              .eq('active', true)
              .order('code', { ascending: true });
            if (basicRes.error && !isMissingTableError(basicRes.error)) {
              throw new Error(basicRes.error.message || 'Could not load bus routes.');
            }
            nextRoutes = basicRes.error ? [] : ((basicRes.data ?? []) as BusRouteRow[]);
          } else if (!isMissingTableError(fullRoutesRes.error)) {
            throw new Error(fullRoutesRes.error.message || 'Could not load bus routes.');
          }
        } else if (!isMissingTableError(fullEndpointsRes.error)) {
          throw new Error(fullEndpointsRes.error.message || 'Could not load bus routes.');
        }

        const stopsRes = await supabase
          .from('bus_stops')
          .select('route_code, stop_order, name, latitude, longitude')
          .order('route_code', { ascending: true })
          .order('stop_order', { ascending: true });

        if (stopsRes.error && !isMissingTableError(stopsRes.error)) {
          throw new Error(stopsRes.error.message || 'Could not load bus stops.');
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
        const resolvedRoute =
          selectedRouteCode && nextRoutes.some((r) => r.code === selectedRouteCode)
            ? selectedRouteCode
            : nextRoutes[0]?.code ?? selectedRouteCode;
        setSelectedRouteCode(resolvedRoute);

        await Promise.all([
          fetchLiveLocations(),
          resolvedRoute ? fetchActiveTripAndCheckIn(resolvedRoute) : Promise.resolve(),
        ]);
        setLastRefreshed(new Date());
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : 'Unable to load bus tracking data.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fetchLiveLocations, fetchActiveTripAndCheckIn, selectedRouteCode]
  );

  useEffect(() => {
    void loadBusData(false);
    // Load once on mount; route changes handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Check if this browser already has a Web Push subscription.
  useEffect(() => {
    void isAlreadySubscribedToPush().then(setPushSubscribed);
  }, []);

  // 1-second clock tick for "last updated" and 60-second delayed-location check.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Poll live coordinates, cached ETA & dynamic coming counts periodically as a fallback.
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const timer = window.setInterval(() => {
      void fetchLiveLocations();
      if (selectedRouteCode && activeTrip) {
        void fetchCachedEta(selectedRouteCode);
        void fetchStopCounts(selectedRouteCode, activeTrip.id);
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [fetchLiveLocations, fetchCachedEta, fetchStopCounts, selectedRouteCode, activeTrip]);

  // Subscribe to global trip departure & arrival notifications (in-app Realtime alerts).
  useEffect(() => {
    if (!isSupabaseConfigured || !user?.id) return;
    const notifChannel = supabase
      .channel('student-trip-notifications')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'trip_notifications' },
        (change) => {
          const row = change.new as {
            id?: string;
            event_type?: string | null;
            title?: string;
            body?: string;
            created_at?: string;
          } | null;
          if (!row?.title) return;
          const eventType: 'departed' | 'arrived' =
            row.event_type === 'arrived' || /arrived/i.test(row.title)
              ? 'arrived'
              : 'departed';
          const body =
            row.body ??
            (eventType === 'arrived'
              ? 'The bus has reached its destination.'
              : 'Tap Refresh to view the live bus map.');
          setTripAlert({
            id: row.id ?? String(Date.now()),
            eventType,
            title: row.title,
            body,
            createdAt: row.created_at ?? new Date().toISOString(),
          });
          if (
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted' &&
            document.hidden
          ) {
            try {
              new Notification(row.title, { body, icon: '/icon.png' });
            } catch {
              // Ignore browser notification errors.
            }
          }
          if (selectedRouteCode) {
            void fetchActiveTripAndCheckIn(selectedRouteCode);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(notifChannel);
    };
  }, [user?.id, selectedRouteCode, fetchActiveTripAndCheckIn]);

  // Load active trip & existing check-in whenever the selected route changes.
  useEffect(() => {
    if (!selectedRouteCode) return;
    void fetchActiveTripAndCheckIn(selectedRouteCode);
  }, [selectedRouteCode, fetchActiveTripAndCheckIn]);

  // Subscribe to real-time driver GPS updates & trip lifecycle changes.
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
      .on('broadcast', { event: BUS_BOARDING_CHANGED_EVENT }, ({ payload }) => {
        const msg = payload as Partial<BusBoardingChangedPayload> | null;
        if (!msg || msg.route_code !== selectedRouteCode) return;
        const targetTripId = msg.trip_id ?? activeTripIdRef.current;
        if (targetTripId) {
          void fetchStopCounts(selectedRouteCode, targetTripId);
        }
      })
      .on('broadcast', { event: BUS_TRIP_STOPPED_EVENT }, ({ payload }) => {
        const msg = payload as Partial<BusTripStoppedPayload> | null;
        if (!msg || msg.route_code !== selectedRouteCode) return;
        setLiveLocations((prev) => {
          const next = { ...prev };
          delete next[selectedRouteCode];
          return next;
        });
        setActiveTrip(null);
        setConfirmedIntent(null);
        setCachedEta(null);
        setStopCounts({});
        setTotalStudentsComing(0);
        setActionNotice('This trip has ended.');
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
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bus_trips',
          filter: `route_code=eq.${selectedRouteCode}`,
        },
        () => {
          void fetchActiveTripAndCheckIn(selectedRouteCode);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bus_eta_cache',
          filter: `route_code=eq.${selectedRouteCode}`,
        },
        (change) => {
          if (change.eventType === 'DELETE') {
            setCachedEta(null);
            return;
          }
          const row = change.new as RawEtaCacheRow | null;
          if (row && row.route_code) {
            setCachedEta(mapEtaCacheRow(row));
          }
        }
      )
      .subscribe();

    channelRef.current = channel;

    return () => {
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [selectedRouteCode, fetchActiveTripAndCheckIn, fetchStopCounts]);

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

  const isDelayed = useMemo(
    () =>
      Boolean(activeBusLocation) &&
      isLocationDelayed(activeBusLocation?.updatedAt, nowMs),
    [activeBusLocation, nowMs]
  );

  // Politely ask compute-bus-eta if an active trip has a fresh GPS fix but no recent cache.
  // The Edge Function deduplicates across all students to at most 1 ORS call per bus per 40s.
  useEffect(() => {
    if (
      !isSupabaseConfigured ||
      !activeTrip ||
      !activeBusLocation ||
      isDelayed ||
      !selectedRouteCode
    ) {
      return;
    }
    const cacheFresh =
      cachedEta &&
      cachedEta.tripId === activeTrip.id &&
      Date.now() - Date.parse(cachedEta.computedAt) < ETA_CLIENT_REFRESH_MS;
    if (cacheFresh) return;
    if (Date.now() - lastEtaInvokeRef.current < ETA_CLIENT_REFRESH_MS) return;

    lastEtaInvokeRef.current = Date.now();
    supabase.functions
      .invoke('compute-bus-eta', { body: { routeCode: selectedRouteCode } })
      .then(({ data }) => {
        if (data?.eta?.route_code) {
          setCachedEta(mapEtaCacheRow(data.eta as RawEtaCacheRow));
        }
      })
      .catch(() => {
        // Rough client-side fallback displays below if server ETA is unavailable.
      });
  }, [activeTrip, activeBusLocation, isDelayed, selectedRouteCode, cachedEta]);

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

  const tripDirection: TripDirection | null =
    activeTrip?.direction === 'to_college' || activeTrip?.direction === 'to_hostel'
      ? activeTrip.direction
      : cachedEta?.direction ?? null;

  // Destination ETA (only shown as live when bus location is NOT delayed >60s)
  const effectiveDestEta = useMemo(() => {
    if (!activeTrip || !activeBusLocation || isDelayed) return null;
    if (cachedEta && cachedEta.tripId === activeTrip.id && cachedEta.durationS >= 0) {
      return {
        distanceM: cachedEta.distanceM,
        durationS: cachedEta.durationS,
        etaAt: cachedEta.etaAt,
        source: cachedEta.source,
        note: cachedEta.note,
      };
    }
    if (!activeRoute || !tripDirection) return null;
    const destLat =
      tripDirection === 'to_college' ? activeRoute.college_lat : activeRoute.hostel_lat;
    const destLng =
      tripDirection === 'to_college' ? activeRoute.college_lng : activeRoute.hostel_lng;
    if (
      typeof destLat !== 'number' ||
      typeof destLng !== 'number' ||
      !isValidLatLng(destLat, destLng)
    ) {
      return null;
    }
    const est = estimateRoughTrip(
      activeBusLocation.latitude,
      activeBusLocation.longitude,
      destLat,
      destLng
    );
    return {
      ...est,
      source: 'estimate' as const,
      note: 'Rough estimate while road ETA loads.',
    };
  }, [activeTrip, activeBusLocation, isDelayed, cachedEta, activeRoute, tripDirection]);

  const selectedStop = useMemo(
    () => routeStops.find((s) => s.stopOrder === selectedStopOrder) ?? null,
    [routeStops, selectedStopOrder]
  );

  // Student's chosen stop ETA
  const chosenStopEta = useMemo(() => {
    if (!activeTrip || !activeBusLocation || isDelayed || !selectedStop) return null;
    const cachedStop =
      cachedEta && cachedEta.tripId === activeTrip.id
        ? cachedEta.stopEtas[String(selectedStop.stopOrder)]
        : undefined;
    if (cachedStop) {
      return {
        distanceM: cachedStop.distanceM,
        durationS: cachedStop.durationS,
        etaAt: cachedStop.etaAt,
        source: cachedEta!.source,
      };
    }
    const est = estimateRoughTrip(
      activeBusLocation.latitude,
      activeBusLocation.longitude,
      selectedStop.latitude,
      selectedStop.longitude
    );
    return {
      ...est,
      source: 'estimate' as const,
    };
  }, [activeTrip, activeBusLocation, isDelayed, selectedStop, cachedEta]);

  const confirmedStopOrderForRoute =
    confirmedIntent && confirmedIntent.routeCode === selectedRouteCode
      ? confirmedIntent.stopOrder
      : null;

  async function handleTogglePushNotifications() {
    if (!user?.id) return;
    setPushBusy(true);
    setPushMessage(null);
    try {
      const result = pushSubscribed
        ? await disableBusPushNotifications(user.id)
        : await enableBusPushNotifications(user.id);
      setPushMessage(result.message);
      if (result.ok) {
        setPushSubscribed(!pushSubscribed);
      }
    } catch {
      setPushMessage('Could not update notification settings.');
    } finally {
      setPushBusy(false);
    }
  }

  async function notifyDriverBoardingChanged(routeCode: string, tripId: string | null) {
    if (!channelRef.current) return;
    const payload: BusBoardingChangedPayload = {
      route_code: routeCode,
      trip_id: tripId,
      changed_at: new Date().toISOString(),
    };
    try {
      await channelRef.current.send({
        type: 'broadcast',
        event: BUS_BOARDING_CHANGED_EVENT,
        payload,
      });
    } catch {
      // Driver also refreshes via polling fallback.
    }
  }

  function handleSelectRoute(routeCode: string) {
    setSelectedRouteCode(routeCode);
    setSelectedStopOrder(null);
    setActionNotice(null);
    setActionError(null);
  }

  function handleSelectStop(stop: BusStopPoint) {
    setSelectedStopOrder(stop.stopOrder);
    setActionNotice(null);
    setActionError(null);
  }

  async function handleImComing() {
    const checkInTarget =
      selectedStop ??
      (routeStops.length === 0 && (activeTrip || tripsTableMissing)
        ? {
            stopOrder: 0,
            name:
              tripDirection === 'to_hostel'
                ? 'College Pickup'
                : tripDirection === 'to_college'
                  ? 'Hostel Pickup'
                  : 'Direct Shuttle Pickup',
          }
        : null);

    if (!checkInTarget || !selectedRouteCode) return;
    if (!user?.id) {
      setActionError('Please sign in to let the driver know you are coming.');
      return;
    }

    if (!tripsTableMissing && !activeTrip) {
      setActionError('No active trip is running on this route right now.');
      return;
    }

    setSubmittingIntent(true);
    setActionNotice(null);
    setActionError(null);

    try {
      const insertPayload: Record<string, unknown> = {
        route_code: selectedRouteCode,
        stop_order: checkInTarget.stopOrder,
        stop_name: checkInTarget.name,
        student_id: user.id,
      };
      if (activeTrip?.id) {
        insertPayload.trip_id = activeTrip.id;
      }

      const { data, error: insertErr } = await supabase
        .from('boarding_requests')
        .insert(insertPayload)
        .select('id, trip_id, route_code, stop_order, stop_name, created_at')
        .single();

      if (insertErr) {
        if (insertErr.code === '23505') {
          // Student already checked in for this trip — load their existing row cleanly.
          await fetchActiveTripAndCheckIn(selectedRouteCode);
          setActionNotice(
            'You already checked in for this trip. Only one "I\'m coming" check-in is allowed per trip.'
          );
          return;
        }
        setActionError(
          insertErr.message || 'Could not send your check-in. Please try again.'
        );
        return;
      }

      const nextIntent: BoardingIntent = {
        id: data?.id ? String(data.id) : null,
        tripId: activeTrip?.id ?? null,
        routeCode: selectedRouteCode,
        stopOrder: checkInTarget.stopOrder,
        stopName: checkInTarget.name,
        savedAt: String(data?.created_at ?? new Date().toISOString()),
      };

      setConfirmedIntent(nextIntent);
      setActionNotice(
        checkInTarget.stopOrder === 0
          ? `Sent to driver for ${checkInTarget.name}.`
          : `Sent to driver for Stop ${checkInTarget.stopOrder} · ${checkInTarget.name}.`
      );
      await notifyDriverBoardingChanged(selectedRouteCode, activeTrip?.id ?? null);
      // Immediately refresh our own view because broadcast uses self: false.
      await fetchStopCounts(selectedRouteCode, activeTrip?.id ?? null);
    } catch {
      setActionError('Network error while sending check-in. Please try again.');
    } finally {
      setSubmittingIntent(false);
    }
  }

  async function handleCancelIntent() {
    if (!confirmedIntent) return;
    setCancellingIntent(true);
    setActionError(null);
    setActionNotice(null);

    try {
      if (confirmedIntent.id && user?.id) {
        const { error: delErr } = await supabase
          .from('boarding_requests')
          .delete()
          .eq('id', confirmedIntent.id)
          .eq('student_id', user.id);

        if (delErr) {
          setActionError(delErr.message || 'Could not cancel your check-in.');
          return;
        }
      }

      const routeCode = confirmedIntent.routeCode;
      const tripId = confirmedIntent.tripId;
      setConfirmedIntent(null);
      setActionNotice('Check-in cancelled. You can choose a different stop.');
      await notifyDriverBoardingChanged(routeCode, tripId);
      // Immediately refresh our own view because broadcast uses self: false.
      await fetchStopCounts(routeCode, tripId);
    } catch {
      setActionError('Network error while cancelling check-in.');
    } finally {
      setCancellingIntent(false);
    }
  }

  const directPickupLabel =
    tripDirection === 'to_hostel'
      ? 'College Pickup'
      : tripDirection === 'to_college'
        ? 'Hostel Pickup'
        : 'Direct Shuttle Pickup';

  const hasCheckInTarget =
    Boolean(selectedStop) || (routeStops.length === 0 && (Boolean(activeTrip) || tripsTableMissing));

  const canCheckIn =
    hasCheckInTarget &&
    Boolean(user?.id) &&
    (Boolean(activeTrip) || tripsTableMissing) &&
    !loadingTrip;

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="rydo-hero-surface flex flex-col gap-4 rounded-2xl p-5 sm:flex-row sm:items-end sm:justify-between sm:p-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-indigo-700">
            {portalLabel}
            <span className="mx-1.5 text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="font-medium normal-case tracking-normal text-slate-600">
              Campus Shuttle
            </span>
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Live Bus Map
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {isStudent
              ? 'Track your bus live, see how many students are coming, and tap "I\'m coming" once per trip.'
              : 'Track the live shuttle location, departure path, ETA, and real-time students coming count.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {isWebPushSupported() && (
            <button
              type="button"
              disabled={pushBusy || !user?.id}
              onClick={() => void handleTogglePushNotifications()}
              className={`inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium shadow-xs transition-all disabled:opacity-60 whitespace-nowrap shrink-0 ${
                pushSubscribed
                  ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100'
                  : 'border-indigo-200 bg-indigo-50/90 text-indigo-800 hover:bg-indigo-100'
              }`}
            >
              {pushBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : pushSubscribed ? (
                <BellOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Bell className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{pushSubscribed ? 'Alerts on' : 'Enable notifications'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadBusData(true)}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white/90 px-4 py-2 text-sm font-medium text-slate-800 shadow-xs transition-all hover:bg-white hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {pushMessage && (
        <div
          role="status"
          className="rydo-banner-enter rydo-card flex items-start justify-between gap-3 rounded-2xl px-4 py-3 text-xs text-slate-700"
        >
          <span>{pushMessage}</span>
          <button
            type="button"
            onClick={() => setPushMessage(null)}
            aria-label="Dismiss notification message"
            className="cursor-pointer text-slate-500 hover:text-slate-900"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {tripAlert && (
        <div
          role="alert"
          className={`rydo-banner-enter flex items-start justify-between gap-3 rounded-2xl border px-4 py-3.5 text-sm shadow-sm ${
            tripAlert.eventType === 'arrived'
              ? 'border-emerald-200/90 bg-gradient-to-r from-emerald-50 via-white to-teal-50/70 text-emerald-950'
              : 'border-indigo-200/90 bg-gradient-to-r from-indigo-50 via-blue-50/70 to-emerald-50/60 text-indigo-950'
          }`}
        >
          <span className="flex items-start gap-2.5">
            {tripAlert.eventType === 'arrived' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            ) : (
              <Bell className="mt-0.5 h-4 w-4 shrink-0 text-indigo-700" aria-hidden="true" />
            )}
            <span>
              <strong className="font-semibold">{tripAlert.title}</strong>
              <span
                className={`block text-xs mt-0.5 ${
                  tripAlert.eventType === 'arrived' ? 'text-emerald-800' : 'text-indigo-800'
                }`}
              >
                {tripAlert.body}
              </span>
            </span>
          </span>
          <button
            type="button"
            onClick={() => setTripAlert(null)}
            aria-label="Dismiss trip alert"
            className={`cursor-pointer ${
              tripAlert.eventType === 'arrived'
                ? 'text-emerald-700 hover:text-emerald-950'
                : 'text-indigo-700 hover:text-indigo-950'
            }`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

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

      {/* Route Selector */}
      {routes.length > 0 ? (
        <div
          role="tablist"
          aria-label="Select bus route"
          className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-slate-200/80 bg-white/75 p-1 shadow-xs"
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
                className={`min-h-[40px] cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-gradient-to-r from-[#0b7e94] via-[#3b68d6] to-[#7c52d6] text-white shadow-sm'
                    : 'text-slate-600 hover:bg-indigo-50/70 hover:text-indigo-800'
                }`}
              >
                <span className="font-mono text-xs tabular-nums">
                  {route.code}
                </span>
                <span
                  className={`mx-1.5 ${active ? 'text-white/70' : 'text-slate-400'}`}
                  aria-hidden="true"
                >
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
        {/* Leaflet Map + Live ETA Summary */}
        <section
          aria-label="Campus bus map"
          className="space-y-3 lg:col-span-8"
        >
          {/* Delayed warning when no GPS update for > 60 seconds */}
          {activeTrip && activeBusLocation && isDelayed && (
            <div
              role="alert"
              className="rydo-banner-enter flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-xs"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div>
                <p className="font-semibold">Location delayed</p>
                <p className="text-xs text-amber-900 mt-0.5">
                  No GPS update received for over 60 seconds (last seen{' '}
                  {formatRelativeAge(activeBusLocation.updatedAt, nowMs)}). Live ETA is
                  paused until fresh coordinates arrive. You can still tap &ldquo;I&apos;m
                  coming&rdquo;.
                </p>
              </div>
            </div>
          )}

          {/* Live ETA strip */}
          {activeTrip && (
            <div className="rydo-tint-teal rydo-card-rise rounded-2xl p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    {tripDirection ? getDirectionPathLabel(tripDirection) : getDirectionLabel(tripDirection)}
                  </span>
                  {!countsUnavailable && (
                    <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 tabular-nums">
                      <Users className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {totalStudentsComing} coming
                      </span>
                    </span>
                  )}
                  {!isDelayed && effectiveDestEta && (
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        effectiveDestEta.source === 'ors'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {effectiveDestEta.source === 'ors'
                        ? 'Road route ETA'
                        : 'Rough estimate'}
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    Last updated:{' '}
                    {activeBusLocation
                      ? formatRelativeAge(activeBusLocation.updatedAt, nowMs)
                      : 'Waiting for GPS'}
                  </span>
                </span>
              </div>

              {isDelayed ? (
                <p className="mt-3 text-xs font-medium text-amber-800">
                  ETA paused — location delayed beyond 60 seconds.
                </p>
              ) : effectiveDestEta ? (
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] text-slate-500">
                      To {getDirectionDestinationShort(tripDirection)}
                    </p>
                    <p className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                      {formatDurationShort(effectiveDestEta.durationS)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Distance left</p>
                    <p className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                      {formatDistanceKm(effectiveDestEta.distanceM)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Expected arrival (IST)</p>
                    <p className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                      {formatTimeIst(effectiveDestEta.etaAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {selectedStop ? `To ${selectedStop.name}` : 'Your chosen stop'}
                    </p>
                    <p className="mt-0.5 text-base font-semibold text-indigo-800 tabular-nums">
                      {chosenStopEta
                        ? `${formatDurationShort(chosenStopEta.durationS)}`
                        : 'Select stop'}
                    </p>
                    {chosenStopEta && (
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {formatTimeIst(chosenStopEta.etaAt)}
                        {chosenStopEta.source === 'estimate' ? ' (est.)' : ''}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-600">
                  Trip is active. Waiting for first live GPS coordinate to calculate arrival
                  time.
                </p>
              )}

              {!isDelayed && effectiveDestEta?.source === 'estimate' && effectiveDestEta.note && (
                <p className="mt-2.5 text-[11px] text-amber-800">
                  {effectiveDestEta.note}
                </p>
              )}
            </div>
          )}

          <BusMap
            stops={routeStops}
            endpoints={mapEndpoints}
            routeLine={cachedEta && activeTrip && cachedEta.tripId === activeTrip.id ? cachedEta.routeGeometry : undefined}
            selectedStopOrder={selectedStopOrder}
            confirmedStopOrder={confirmedStopOrderForRoute}
            location={activeBusLocation}
            routeCode={selectedRouteCode || undefined}
            busDelayed={isDelayed}
            onSelectStop={handleSelectStop}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeBusLocation && !isDelayed
                      ? 'bg-emerald-500 animate-pulse'
                      : activeTrip
                        ? 'bg-amber-500'
                        : 'bg-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {activeBusLocation
                    ? isDelayed
                      ? `Location delayed · last seen ${formatTimeIst(activeBusLocation.updatedAt)} IST`
                      : `Live GPS · updated ${formatRelativeAge(activeBusLocation.updatedAt, nowMs)}`
                    : activeTrip
                      ? 'Trip active — waiting for GPS fix'
                      : 'No active trip right now'}
                </span>
              </span>
              {activeRoute?.bus_number && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{activeRoute.bus_number}</span>
                </>
              )}
              {activeRoute?.driver_name && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Driver: {activeRoute.driver_name}</span>
                </>
              )}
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
        <aside className="rydo-tint-iris rydo-card-rise rounded-2xl p-5 shadow-xs lg:col-span-4" style={{ animationDelay: '70ms' }}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Stops
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {isStudent
                  ? 'Tap a stop here or on the map to select it.'
                  : 'Live boarding counts by stop for the active trip.'}
              </p>
            </div>
            <div className="flex flex-col items-end gap-0.5 shrink-0">
              {activeTrip && !countsUnavailable && (
                <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 tabular-nums">
                  <Users className="h-3 w-3" aria-hidden="true" />
                  <span>{totalStudentsComing} coming</span>
                </span>
              )}
              {routeStops.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {routeStops.length} stops
                </span>
              )}
            </div>
          </div>

          <div className="mt-4">
            {loading ? (
              <div className="space-y-2.5" aria-busy="true">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="rydo-skeleton h-12 rounded-xl"
                  />
                ))}
              </div>
            ) : routeStops.length === 0 ? (
              <div className="rounded-xl border border-dashed border-iris-200 bg-white/70 px-4 py-6 text-center">
                <Bus
                  className="mx-auto h-6 w-6 text-iris-500"
                  aria-hidden="true"
                />
                <p className="mt-2 text-sm font-semibold text-slate-900">
                  {activeTrip ? directPickupLabel : 'Direct College ↔ Hostel shuttle'}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {activeTrip
                    ? 'No intermediate stops set — you can tap "I\'m coming" below directly.'
                    : 'No intermediate stops configured yet. You can still tap "I\'m coming" once the driver goes live.'}
                </p>
                {activeTrip && !countsUnavailable && (stopCounts[0] ?? 0) > 0 && (
                  <p className="mt-2 inline-flex rounded-lg bg-iris-50 px-2.5 py-1 text-xs font-semibold text-iris-800 tabular-nums">
                    {stopCounts[0]} coming
                  </p>
                )}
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
                        className={`flex min-h-[48px] w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-indigo-600 ${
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
                        <div className="flex items-center gap-2 shrink-0">
                          {activeTrip && !countsUnavailable && (stopCounts[stop.stopOrder] ?? 0) > 0 && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                              {stopCounts[stop.stopOrder]} coming
                            </span>
                          )}
                          {isConfirmed ? (
                            <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap">
                              You
                            </span>
                          ) : isSelected && isStudent ? (
                            <span className="text-xs font-medium text-indigo-700 whitespace-nowrap">
                              Selected
                            </span>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <hr className="my-5 border-slate-200" />

          {actionError && (
            <div
              role="alert"
              className="mb-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600"
                aria-hidden="true"
              />
              <span>{actionError}</span>
            </div>
          )}

          {/* "I'm coming" action — students only (strictly one per student per trip) */}
          {!isStudent ? (
            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  Total students coming
                </span>
                <span className="text-base font-semibold text-indigo-800 tabular-nums">
                  {countsUnavailable ? '—' : totalStudentsComing}
                </span>
              </div>
              <p className="text-[11px] text-slate-600">
                {activeTrip
                  ? 'Updated live as students tap "I\'m coming" or cancel. Only anonymous stop counts are shown.'
                  : 'No active trip right now. Live counts will appear automatically as soon as the driver starts a trip.'}
              </p>
              {countsUnavailable && (
                <p className="text-[11px] text-amber-800">
                  Run <span className="font-mono">017_departure_alerts_and_live_counts.sql</span>{' '}
                  in Supabase SQL Editor to enable live counts.
                </p>
              )}
            </div>
          ) : confirmedIntent &&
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
                    {confirmedIntent.stopOrder === 0
                      ? confirmedIntent.stopName
                      : (
                        <>
                          Stop {confirmedIntent.stopOrder}
                          <span className="mx-1.5" aria-hidden="true">
                            ·
                          </span>
                          {confirmedIntent.stopName}
                        </>
                      )}
                  </p>
                  <p className="mt-1 text-[11px] text-emerald-700">
                    One check-in per trip. Cancel below if you need to change
                    your stop.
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
                disabled={cancellingIntent}
                onClick={() => void handleCancelIntent()}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {cancellingIntent && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                <span>Cancel check-in</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {!loadingTrip && !activeTrip && !tripsTableMissing && selectedRouteCode && (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  Waiting for the driver to start this trip. Once started, you
                  can tap &ldquo;I&apos;m coming&rdquo; (once per trip).
                </p>
              )}

              {tripsTableMissing && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Run <span className="font-mono">010_bus_trips_and_strict_rls.sql</span>{' '}
                  in Supabase SQL Editor to enable trip tracking and strict
                  one-per-trip check-ins.
                </p>
              )}

              <div className="flex items-start gap-2 text-xs text-slate-600">
                <MapPin
                  className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
                  aria-hidden="true"
                />
                <span>
                  {selectedStop
                    ? `Selected stop: ${selectedStop.stopOrder}. ${selectedStop.name}`
                    : routeStops.length === 0 && (activeTrip || tripsTableMissing)
                      ? `Direct pickup: ${directPickupLabel}`
                      : routeStops.length === 0
                        ? 'Once the driver goes live, tap "I\'m coming" to reserve your check-in.'
                        : 'Choose your stop above or on the map before tapping "I\'m coming".'}
                </span>
              </div>

              {actionNotice && (
                <p className="text-xs leading-relaxed text-slate-600">
                  {actionNotice}
                </p>
              )}

              <button
                type="button"
                disabled={!canCheckIn || submittingIntent}
                onClick={() => void handleImComing()}
                className="rydo-btn-primary flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-none disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none whitespace-nowrap shrink-0"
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
