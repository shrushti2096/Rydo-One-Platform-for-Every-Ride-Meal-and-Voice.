// Supabase Edge Function: compute-bus-eta
// Calculates driving ETA & road polyline ONCE per bus per 40 seconds using
// OpenRouteService (secret: ORS_API_KEY) and caches it in public.bus_eta_cache
// so students never call OpenRouteService directly.
//
// Falls back cleanly to a clearly labelled rough estimate (source: 'estimate')
// using Haversine × road factor and historical same-hour trip speeds when
// ORS_API_KEY is unset, timed out, rate-limited, or returns an error.
//
// Deploy:
//   supabase secrets set ORS_API_KEY=your_ors_key_here
//   supabase functions deploy compute-bus-eta

import { createClient } from 'jsr:@supabase/supabase-js@2';

const CACHE_TTL_SECONDS = 40;
const ORS_TIMEOUT_MS = 10_000;
const ROAD_FACTOR = 1.35;
const DEFAULT_AVG_SPEED_MPS = (22 * 1000) / 3600; // 22 km/h Pune city fallback

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allowOrigin =
    ALLOWED_ORIGINS.length === 0
      ? origin || 'null'
      : ALLOWED_ORIGINS.includes(origin)
        ? origin
        : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

interface StopRow {
  stop_order: number;
  name: string;
  latitude: number;
  longitude: number;
}

interface StopEtaEntry {
  stopOrder: number;
  stopName: string;
  distanceM: number;
  durationS: number;
  etaAt: string;
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidCoord(lat: unknown, lng: unknown): lat is number {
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

function getCurrentHourIst(): number {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  const parsed = Number(formatted);
  return Number.isFinite(parsed) ? parsed % 24 : new Date().getUTCHours();
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
      return new Response(
        JSON.stringify({ error: 'Server environment is incomplete.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      return new Response(JSON.stringify({ error: 'Authentication required.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Verify caller JWT
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Invalid or expired session.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Reject deactivated users
    const { data: deactivated } = await admin
      .from('deactivated_users')
      .select('user_id')
      .eq('user_id', userData.user.id)
      .maybeSingle();
    if (deactivated) {
      return new Response(JSON.stringify({ error: 'Account is deactivated.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = (await req.json().catch(() => ({}))) as { routeCode?: unknown };
    const routeCode = typeof body.routeCode === 'string' ? body.routeCode.trim() : '';
    if (!routeCode || routeCode.length > 64) {
      return new Response(JSON.stringify({ error: 'Valid routeCode is required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Load active trip for this route
    const { data: activeTrip } = await admin
      .from('bus_trips')
      .select('id, route_code, direction, started_at, status')
      .eq('route_code', routeCode)
      .eq('status', 'active')
      .maybeSingle();

    if (!activeTrip) {
      return new Response(
        JSON.stringify({ error: 'No active trip for this bus right now.' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const nowMs = Date.now();
    const direction =
      activeTrip.direction === 'to_college' || activeTrip.direction === 'to_hostel'
        ? activeTrip.direction
        : null;

    // Return cached ETA if computed less than CACHE_TTL_SECONDS ago for this trip
    const { data: cachedRow } = await admin
      .from('bus_eta_cache')
      .select(
        'route_code, trip_id, direction, distance_m, duration_s, eta_at, stop_etas, route_geometry, source, note, computed_at'
      )
      .eq('route_code', routeCode)
      .maybeSingle();

    if (
      cachedRow &&
      cachedRow.trip_id === activeTrip.id &&
      cachedRow.computed_at &&
      nowMs - Date.parse(cachedRow.computed_at) < CACHE_TTL_SECONDS * 1000
    ) {
      return new Response(JSON.stringify({ cached: true, eta: cachedRow }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Load latest bus location, route endpoints, and ordered stops
    const [{ data: locRow }, { data: routeRow }, { data: stopRows }] = await Promise.all([
      admin
        .from('bus_locations')
        .select('latitude, longitude, updated_at')
        .eq('route_code', routeCode)
        .maybeSingle(),
      admin
        .from('bus_routes')
        .select(
          'code, name, college_lat, college_lng, college_confirmed, hostel_lat, hostel_lng, hostel_confirmed'
        )
        .eq('code', routeCode)
        .maybeSingle(),
      admin
        .from('bus_stops')
        .select('stop_order, name, latitude, longitude')
        .eq('route_code', routeCode)
        .order('stop_order', { ascending: true }),
    ]);

    if (!locRow || !isValidCoord(locRow.latitude, locRow.longitude)) {
      return new Response(
        JSON.stringify({ error: 'Waiting for first GPS fix from the bus.' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const busLat = locRow.latitude;
    const busLng = locRow.longitude;
    const orderedStops = ((stopRows ?? []) as StopRow[]).filter((s) =>
      isValidCoord(s.latitude, s.longitude)
    );
    const directionalStops =
      direction === 'to_hostel' ? [...orderedStops].reverse() : orderedStops;

    // Determine confirmed destination endpoint (never guessed or unconfirmed!)
    let destPoint: { lat: number; lng: number; label: string } | null = null;
    if (
      direction === 'to_college' &&
      routeRow?.college_confirmed === true &&
      isValidCoord(routeRow?.college_lat, routeRow?.college_lng)
    ) {
      destPoint = {
        lat: routeRow.college_lat,
        lng: routeRow.college_lng,
        label: 'College',
      };
    } else if (
      direction === 'to_hostel' &&
      routeRow?.hostel_confirmed === true &&
      isValidCoord(routeRow?.hostel_lat, routeRow?.hostel_lng)
    ) {
      destPoint = {
        lat: routeRow.hostel_lat,
        lng: routeRow.hostel_lng,
        label: 'Hostel',
      };
    } else if (directionalStops.length > 0) {
      const last = directionalStops[directionalStops.length - 1];
      destPoint = { lat: last.latitude, lng: last.longitude, label: last.name };
    }

    if (!destPoint) {
      return new Response(
        JSON.stringify({
          error:
            'Route endpoints are not configured yet. Ask the Admin to set and confirm College and Hostel locations.',
        }),
        { status: 422, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Build remaining waypoints: [bus, ...stops closer to destination than bus, dest]
    const distBusToDest = haversineMeters(busLat, busLng, destPoint.lat, destPoint.lng);
    const aheadStops = directionalStops.filter((s) => {
      const stopToDest = haversineMeters(s.latitude, s.longitude, destPoint!.lat, destPoint!.lng);
      const busToStop = haversineMeters(busLat, busLng, s.latitude, s.longitude);
      return stopToDest < distBusToDest + 250 && busToStop > 40;
    });

    const waypoints: Array<{ lat: number; lng: number; stop?: StopRow }> = [
      { lat: busLat, lng: busLng },
      ...aheadStops.map((s) => ({ lat: s.latitude, lng: s.longitude, stop: s })),
      { lat: destPoint.lat, lng: destPoint.lng },
    ];

    // Historical time-of-day speed adjustment (if ≥3 past trips exist)
    let historicalSpeedMps = DEFAULT_AVG_SPEED_MPS;
    let usedHistory = false;
    if (direction) {
      const { data: histRows } = await admin.rpc('get_historical_trip_avg_seconds', {
        p_route_code: routeCode,
        p_direction: direction,
        p_hour_ist: getCurrentHourIst(),
      });
      const hist = Array.isArray(histRows) ? histRows[0] : histRows;
      if (
        hist &&
        typeof hist.avg_duration_s === 'number' &&
        hist.avg_duration_s > 60 &&
        typeof hist.sample_count === 'number' &&
        hist.sample_count >= 3 &&
        isValidCoord(routeRow?.college_lat, routeRow?.college_lng) &&
        isValidCoord(routeRow?.hostel_lat, routeRow?.hostel_lng)
      ) {
        const fullRoadMeters =
          haversineMeters(
            routeRow.college_lat,
            routeRow.college_lng,
            routeRow.hostel_lat,
            routeRow.hostel_lng
          ) * ROAD_FACTOR;
        const candidateSpeed = fullRoadMeters / hist.avg_duration_s;
        if (candidateSpeed >= 2 && candidateSpeed <= 20) {
          historicalSpeedMps = candidateSpeed;
          usedHistory = true;
        }
      }
    }

    let source: 'ors' | 'estimate' = 'estimate';
    let note: string | null = null;
    let totalDistanceM = 0;
    let totalDurationS = 0;
    let routeGeometry: Array<[number, number]> = [];
    const stopEtas: Record<string, StopEtaEntry> = {};

    function decodePolyline(encoded: string): Array<[number, number]> {
      const coords: Array<[number, number]> = [];
      let index = 0;
      let lat = 0;
      let lng = 0;

      while (index < encoded.length) {
        let result = 0;
        let shift = 0;
        let byte = 0;
        do {
          if (index >= encoded.length) return coords;
          byte = encoded.charCodeAt(index++) - 63;
          result |= (byte & 0x1f) << shift;
          shift += 5;
        } while (byte >= 0x20);
        const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
        lat += dLat;

        result = 0;
        shift = 0;
        do {
          if (index >= encoded.length) return coords;
          byte = encoded.charCodeAt(index++) - 63;
          result |= (byte & 0x1f) << shift;
          shift += 5;
        } while (byte >= 0x20);
        const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
        lng += dLng;

        const outLat = lat / 1e5;
        const outLng = lng / 1e5;
        if (Number.isFinite(outLat) && Number.isFinite(outLng)) {
          coords.push([outLat, outLng]);
        }
      }

      return coords;
    }

    const orsApiKey = Deno.env.get('ORS_API_KEY')?.trim();
    if (orsApiKey && waypoints.length >= 2 && waypoints.length <= 50) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), ORS_TIMEOUT_MS);
      try {
        const orsResp = await fetch(
          'https://api.heigit.org/openrouteservice/v2/directions/driving-car',
          {
            method: 'POST',
            signal: controller.signal,
            headers: {
              Authorization: orsApiKey,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              coordinates: waypoints.map((w) => [w.lng, w.lat]),
              instructions: false,
            }),
          }
        );

        if (orsResp.ok) {
          const data = (await orsResp.json()) as {
            routes?: Array<{
              geometry?: string | { coordinates?: Array<[number, number]> };
              segments?: Array<{ distance?: number; duration?: number }>;
              summary?: { distance?: number; duration?: number };
            }>;
          };

          const route = data.routes?.[0];
          const segments = route?.segments ?? [];
          const summary = route?.summary;

          if (summary && typeof summary.distance === 'number' && typeof summary.duration === 'number') {
            source = 'ors';
            totalDistanceM = Math.max(0, Math.round(summary.distance));
            totalDurationS = Math.max(0, Math.round(summary.duration));

            if (typeof route?.geometry === 'string' && route.geometry.length > 0) {
              routeGeometry = decodePolyline(route.geometry);
            } else if (
              route?.geometry &&
              typeof route.geometry === 'object' &&
              Array.isArray(route.geometry.coordinates)
            ) {
              routeGeometry = route.geometry.coordinates
                .filter((c) => Array.isArray(c) && c.length >= 2)
                .map(([lng, lat]) => [lat, lng]);
            }

            let cumDist = 0;
            let cumDur = 0;
            for (let i = 0; i < segments.length; i += 1) {
              cumDist += Math.max(0, segments[i]?.distance ?? 0);
              cumDur += Math.max(0, segments[i]?.duration ?? 0);
              const wp = waypoints[i + 1];
              if (wp?.stop) {
                stopEtas[String(wp.stop.stop_order)] = {
                  stopOrder: wp.stop.stop_order,
                  stopName: wp.stop.name,
                  distanceM: Math.round(cumDist),
                  durationS: Math.round(cumDur),
                  etaAt: new Date(nowMs + cumDur * 1000).toISOString(),
                };
              }
            }
          } else {
            note = 'OpenRouteService response was incomplete; showing rough estimate.';
          }
        } else if (orsResp.status === 429) {
          note = 'ETA service rate limit reached; showing rough estimate.';
        } else {
          note = 'Road ETA service unavailable; showing rough estimate.';
        }
      } catch (err) {
        note =
          err instanceof Error && err.name === 'AbortError'
            ? 'Road ETA service timed out; showing rough estimate.'
            : 'Road ETA service unavailable; showing rough estimate.';
      } finally {
        clearTimeout(timeoutId);
      }
    } else if (!orsApiKey) {
      note = 'Rough estimate (ORS_API_KEY not configured on server).';
    }

    // Fallback rough estimate if ORS didn't succeed
    if (source === 'estimate') {
      let cumDist = 0;
      let cumDur = 0;
      routeGeometry = waypoints.map((w) => [w.lat, w.lng]);
      for (let i = 1; i < waypoints.length; i += 1) {
        const segMeters =
          haversineMeters(
            waypoints[i - 1].lat,
            waypoints[i - 1].lng,
            waypoints[i].lat,
            waypoints[i].lng
          ) * ROAD_FACTOR;
        const segSec = segMeters / historicalSpeedMps;
        cumDist += segMeters;
        cumDur += segSec;
        const wp = waypoints[i];
        if (wp.stop) {
          stopEtas[String(wp.stop.stop_order)] = {
            stopOrder: wp.stop.stop_order,
            stopName: wp.stop.name,
            distanceM: Math.round(cumDist),
            durationS: Math.round(cumDur),
            etaAt: new Date(nowMs + cumDur * 1000).toISOString(),
          };
        }
      }
      totalDistanceM = Math.round(cumDist);
      totalDurationS = Math.round(cumDur);
      if (!note) {
        note = usedHistory
          ? 'Rough estimate adjusted using recent trip times.'
          : 'Rough straight-line estimate (road ETA unavailable).';
      }
    }

    const etaPayload = {
      route_code: routeCode,
      trip_id: activeTrip.id,
      direction,
      distance_m: totalDistanceM,
      duration_s: totalDurationS,
      eta_at: new Date(nowMs + totalDurationS * 1000).toISOString(),
      stop_etas: stopEtas,
      route_geometry: routeGeometry,
      source,
      note,
      computed_at: new Date(nowMs).toISOString(),
    };

    const { error: upsertErr } = await admin
      .from('bus_eta_cache')
      .upsert(etaPayload, { onConflict: 'route_code' });

    if (upsertErr) {
      return new Response(
        JSON.stringify({ error: 'Failed to save ETA cache.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ cached: false, eta: etaPayload }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(
      JSON.stringify({ error: 'Unexpected error while computing ETA.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
