export interface BusBroadcastLocation {
  route_code: string;
  latitude: number;
  longitude: number;
  updated_at: string;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
}

export interface BusTripStoppedPayload {
  route_code: string;
  trip_id?: string | null;
  stopped_at: string;
}

export interface BusBoardingChangedPayload {
  route_code: string;
  trip_id?: string | null;
  changed_at: string;
}

export const BUS_LOCATION_EVENT = 'location';
export const BUS_TRIP_STOPPED_EVENT = 'trip_stopped';
export const BUS_BOARDING_CHANGED_EVENT = 'boarding_changed';

export function getBusChannelName(routeCode: string): string {
  return `bus-live:${routeCode.trim()}`;
}

export function isValidLatitude(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= -90 &&
    value <= 90
  );
}

export function isValidLongitude(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= -180 &&
    value <= 180
  );
}

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  return isValidLatitude(lat) && isValidLongitude(lng);
}
