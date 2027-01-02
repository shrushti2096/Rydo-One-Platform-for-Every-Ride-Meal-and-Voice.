export type TripDirection = 'to_college' | 'to_hostel';
export type RouteEndpointKind = 'college' | 'hostel';

export interface RouteEndpoint {
  lat: number;
  lng: number;
  confirmed: boolean;
  label: string;
  address: string;
}

export interface StopEtaEntry {
  stopOrder: number;
  stopName: string;
  distanceM: number;
  durationS: number;
  etaAt: string;
}

export interface CachedBusEta {
  routeCode: string;
  tripId: string | null;
  direction: TripDirection | null;
  distanceM: number;
  durationS: number;
  etaAt: string | null;
  stopEtas: Record<string, StopEtaEntry>;
  routeGeometry: Array<[number, number]>;
  source: 'ors' | 'estimate';
  note: string | null;
  computedAt: string;
}

/**
 * Exact endpoint addresses requested for the single Rydo campus shuttle route.
 * Coordinates are intentionally NOT hardcoded or guessed — the Admin must pick
 * both points on the Leaflet map and explicitly confirm them in BusRoutes.
 */
export const DEFAULT_COLLEGE_ADDRESS =
  'Pimpri Chinchwad College of Engineering and Research, Laxmi Nagar Road, Ravet, Haveli, Pune';

export const DEFAULT_HOSTEL_ADDRESS =
  'PCET Residential Facility Hostel, Dharmraj Chowk, DY Patil Road, near Akurdi Railway Station, Pune';

export const ARRIVAL_SUGGEST_RADIUS_M = 100;
export const LOCATION_DELAYED_MS = 60_000;
export const GPS_UPDATE_INTERVAL_MS = 6_000; // 5–10 seconds
export const ETA_CLIENT_REFRESH_MS = 45_000; // server caches 40s per bus
export const ROUGH_ROAD_FACTOR = 1.35;
export const DEFAULT_CITY_SPEED_MPS = (22 * 1000) / 3600; // ~22 km/h Pune city fallback

export function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusM = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadiusM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimateRoughTrip(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  avgSpeedMps = DEFAULT_CITY_SPEED_MPS,
  nowMs = Date.now()
): { distanceM: number; durationS: number; etaAt: string } {
  const straight = haversineMeters(fromLat, fromLng, toLat, toLng);
  const distanceM = Math.max(0, Math.round(straight * ROUGH_ROAD_FACTOR));
  const safeSpeed = avgSpeedMps > 0 ? avgSpeedMps : DEFAULT_CITY_SPEED_MPS;
  const durationS = Math.max(0, Math.round(distanceM / safeSpeed));
  return {
    distanceM,
    durationS,
    etaAt: new Date(nowMs + durationS * 1000).toISOString(),
  };
}

export function isWithinArrivalRadius(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  radiusMeters = ARRIVAL_SUGGEST_RADIUS_M
): boolean {
  return haversineMeters(lat1, lng1, lat2, lng2) <= radiusMeters;
}

export function isLocationDelayed(
  updatedAtIso: string | null | undefined,
  nowMs = Date.now(),
  thresholdMs = LOCATION_DELAYED_MS
): boolean {
  if (!updatedAtIso) return true;
  const parsed = Date.parse(updatedAtIso);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > thresholdMs;
}

export function getDirectionFromEndpoints(
  source: RouteEndpointKind | null | undefined,
  destination: RouteEndpointKind | null | undefined
): TripDirection | null {
  if (!source || !destination || source === destination) return null;
  if (source === 'college' && destination === 'hostel') return 'to_hostel';
  if (source === 'hostel' && destination === 'college') return 'to_college';
  return null;
}

export function getDirectionEndpoints(
  direction: TripDirection | null | undefined
): { source: RouteEndpointKind; destination: RouteEndpointKind } | null {
  if (direction === 'to_hostel') {
    return { source: 'college', destination: 'hostel' };
  }
  if (direction === 'to_college') {
    return { source: 'hostel', destination: 'college' };
  }
  return null;
}

export function getDirectionPathLabel(direction: TripDirection | null | undefined): string {
  if (direction === 'to_hostel') return 'College → Hostel';
  if (direction === 'to_college') return 'Hostel → College';
  return 'Route path';
}

export function getDepartureAlertTitle(direction: TripDirection | null | undefined): string {
  if (direction === 'to_hostel') {
    return 'Bus has departed from College, heading to Hostel';
  }
  if (direction === 'to_college') {
    return 'Bus has departed from Hostel, heading to College';
  }
  return 'Bus has departed';
}

export function getArrivalAlertTitle(direction: TripDirection | null | undefined): string {
  if (direction === 'to_hostel') {
    return 'Bus has arrived at Hostel';
  }
  if (direction === 'to_college') {
    return 'Bus has arrived at College';
  }
  return 'Bus has arrived';
}

export function getDirectionLabel(direction: TripDirection | null | undefined): string {
  if (direction === 'to_college') return 'Hostel → College';
  if (direction === 'to_hostel') return 'College → Hostel';
  return 'In transit';
}

export function getDirectionDestinationShort(
  direction: TripDirection | null | undefined
): string {
  if (direction === 'to_college') return 'College';
  if (direction === 'to_hostel') return 'Hostel';
  return 'Destination';
}

export function formatDistanceKm(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDurationShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return '< 1 min';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs} hr ${mins} min` : `${hrs} hr`;
}

export function formatTimeIst(isoOrMs: string | number | null | undefined): string {
  if (isoOrMs === null || isoOrMs === undefined) return '—';
  const date = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatRelativeAge(
  updatedAtIso: string | null | undefined,
  nowMs = Date.now()
): string {
  if (!updatedAtIso) return 'No update yet';
  const parsed = Date.parse(updatedAtIso);
  if (!Number.isFinite(parsed)) return 'No update yet';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return secs > 0 ? `${mins}m ${secs}s ago` : `${mins}m ago`;
}
