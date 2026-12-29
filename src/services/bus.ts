import { supabase } from '../lib/supabase';

export async function fetchActiveBusRoutes() {
  return supabase
    .from('bus_routes')
    .select(
      'code, name, bus_number, driver_id, driver_name, capacity, active, college_name, college_lat, college_lng, college_confirmed, hostel_name, hostel_lat, hostel_lng, hostel_confirmed'
    )
    .eq('active', true)
    .order('code', { ascending: true });
}

export async function fetchBusStops(routeCode: string) {
  return supabase
    .from('bus_stops')
    .select('route_code, stop_order, name, latitude, longitude')
    .eq('route_code', routeCode)
    .order('stop_order', { ascending: true });
}

export async function fetchActiveBusTrip(routeCode: string) {
  return supabase
    .from('bus_trips')
    .select('id, route_code, driver_id, direction, status, started_at, ended_at')
    .eq('route_code', routeCode)
    .eq('status', 'active')
    .maybeSingle();
}

export async function fetchBusStopCounts(
  routeCode: string,
  tripId?: string | null,
  sinceIso?: string | null
) {
  return supabase.rpc('get_bus_stop_counts', {
    p_route_code: routeCode,
    p_trip_id: tripId ?? null,
    p_since: sinceIso ?? null,
  });
}

export async function fetchCachedBusEta(routeCode: string) {
  return supabase
    .from('bus_eta_cache')
    .select(
      'route_code, trip_id, direction, distance_m, duration_s, eta_at, stop_etas, route_geometry, source, note, computed_at'
    )
    .eq('route_code', routeCode)
    .maybeSingle();
}

export async function invokeComputeBusEta(routeCode: string) {
  return supabase.functions.invoke('compute-bus-eta', {
    body: { routeCode },
  });
}

export async function invokeSendTripPush(tripId: string) {
  return supabase.functions.invoke('send-trip-push', {
    body: { tripId },
  });
}
