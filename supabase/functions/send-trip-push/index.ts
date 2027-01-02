// Supabase Edge Function: send-trip-push
// Sends a Web Push notification ONCE per trip to EVERY subscribed device of
// ALL active students, bus coordinators, and wardens when the assigned driver
// starts a trip.
//
// Guarantees:
// - Verifies caller JWT, active status, and assigned driver/admin role.
// - Atomically claims trip_notifications.push_sent_at so Web Push is sent at
//   most once per trip (even if invoked twice or concurrently).
// - Paginates through all active recipient profiles and push_subscriptions rows
//   so multiple devices per user (and >1000 devices total) are all reached.
// - Deletes expired/gone subscriptions (HTTP 404 or 410).
// - Continues sending to remaining devices if one send fails.
// - VAPID_SUBJECT is strictly the developer contact (mailto: or https://),
//   never a recipient address.
//
// Secrets required for Web Push (optional — in-app Realtime still works without them):
//   supabase secrets set VAPID_PUBLIC_KEY=...
//   supabase secrets set VAPID_PRIVATE_KEY=...
//   supabase secrets set VAPID_SUBJECT=mailto:developer@your-college.edu
// Deploy:
//   supabase functions deploy send-trip-push

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const PAGE_SIZE = 1000;
const DELETE_BATCH_SIZE = 200;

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
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

interface PushSubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => Promise<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await fetchPage(from, to);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return rows;
}

function isValidVapidSubject(subject: string): boolean {
  return subject.startsWith('mailto:') || subject.startsWith('https://');
}

function getPushStatusCode(err: unknown): number {
  if (typeof err === 'object' && err !== null && 'statusCode' in err) {
    const code = Number((err as { statusCode?: unknown }).statusCode);
    return Number.isFinite(code) ? code : 0;
  }
  return 0;
}

async function deleteStaleSubscriptions(
  admin: SupabaseClient,
  ids: string[]
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < ids.length; i += DELETE_BATCH_SIZE) {
    const chunk = ids.slice(i, i + DELETE_BATCH_SIZE);
    const { error } = await admin.from('push_subscriptions').delete().in('id', chunk);
    if (!error) {
      deleted += chunk.length;
    }
  }
  return deleted;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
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

    const callerId = userData.user.id;
    const admin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Public-key lookup for logged-in browsers when VITE_VAPID_PUBLIC_KEY is not set.
    // Strictly returns the PUBLIC key only — never VAPID_PRIVATE_KEY.
    if (req.method === 'GET') {
      const publicKey = (
        Deno.env.get('VAPID_PUBLIC_KEY') ||
        Deno.env.get('VITEVAPID_PUBLIC_KEY') ||
        ''
      ).trim();
      if (!publicKey) {
        return new Response(
          JSON.stringify({ error: 'VAPID_PUBLIC_KEY is not configured in Supabase secrets.' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ vapidPublicKey: publicKey }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = (await req.json().catch(() => ({}))) as {
      tripId?: unknown;
      eventType?: unknown;
    };
    const tripId = typeof body.tripId === 'string' ? body.tripId.trim() : '';
    const eventType: 'departed' | 'arrived' =
      body.eventType === 'arrived' ? 'arrived' : 'departed';

    if (!tripId) {
      return new Response(JSON.stringify({ error: 'tripId is required.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Load caller role & active status + trip
    const [{ data: deactivated }, { data: profile }, { data: trip }] = await Promise.all([
      admin.from('deactivated_users').select('user_id').eq('user_id', callerId).maybeSingle(),
      admin.from('profiles').select('role').eq('id', callerId).maybeSingle(),
      admin
        .from('bus_trips')
        .select('id, route_code, driver_id, direction, status')
        .eq('id', tripId)
        .maybeSingle(),
    ]);

    if (deactivated) {
      return new Response(JSON.stringify({ error: 'Account is deactivated.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!trip) {
      return new Response(JSON.stringify({ error: 'Trip not found.' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (eventType === 'departed' && trip.status !== 'active') {
      return new Response(
        JSON.stringify({ error: 'Departure alerts can only be sent for an active trip.' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { data: route } = await admin
      .from('bus_routes')
      .select('code, name, driver_id')
      .eq('code', trip.route_code)
      .maybeSingle();

    const callerRole = (profile?.role ?? '').toLowerCase();
    const isAdmin = callerRole === 'admin' || callerRole === 'super_admin';
    const isAssignedDriver =
      trip.driver_id === callerId && route?.driver_id === callerId;

    if (!isAdmin && !isAssignedDriver) {
      return new Response(
        JSON.stringify({ error: 'Only the assigned driver or admin can send trip alerts.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const routeLabel = route?.name ?? trip.route_code;
    const title =
      eventType === 'arrived'
        ? trip.direction === 'to_hostel'
          ? 'Bus has arrived at Hostel'
          : trip.direction === 'to_college'
            ? 'Bus has arrived at College'
            : 'Bus has arrived'
        : trip.direction === 'to_hostel'
          ? 'Bus has departed from College, heading to Hostel'
          : trip.direction === 'to_college'
            ? 'Bus has departed from Hostel, heading to College'
            : 'Bus has departed';
    const bodyText =
      eventType === 'arrived'
        ? trip.direction === 'to_hostel'
          ? `${routeLabel} has arrived at the Hostel. Trip completed.`
          : trip.direction === 'to_college'
            ? `${routeLabel} has arrived at College. Trip completed.`
            : `${routeLabel} has arrived at its destination. Trip completed.`
        : trip.direction === 'to_hostel'
          ? `${routeLabel} departed from College and is heading to the Hostel. Live GPS location is now active.`
          : trip.direction === 'to_college'
            ? `${routeLabel} departed from Hostel and is heading to College. Live GPS location is now active.`
            : `${routeLabel} is now sharing live GPS location.`;

    // Ensure the single per-(trip, event_type) notification row exists (idempotent with DB triggers)
    const upsertRes = await admin
      .from('trip_notifications')
      .upsert(
        {
          trip_id: trip.id,
          event_type: eventType,
          route_code: trip.route_code,
          direction: trip.direction,
          title,
          body: bodyText,
        },
        { onConflict: 'trip_id,event_type', ignoreDuplicates: true }
      );

    // Fallback for databases that have not yet run 019_bus_arrival_and_departure_notifications.sql
    const missingEventTypeCol =
      Boolean(upsertRes.error) &&
      /event_type/i.test(upsertRes.error?.message ?? '');

    if (missingEventTypeCol && eventType === 'departed') {
      await admin
        .from('trip_notifications')
        .upsert(
          {
            trip_id: trip.id,
            route_code: trip.route_code,
            direction: trip.direction,
            title,
            body: bodyText,
          },
          { onConflict: 'trip_id', ignoreDuplicates: true }
        );
    }

    // Check VAPID configuration (VAPID_SUBJECT is strictly the developer contact, never a recipient)
    const vapidPublic = (
      Deno.env.get('VAPID_PUBLIC_KEY') ||
      Deno.env.get('VITEVAPID_PUBLIC_KEY') ||
      ''
    ).trim();
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY')?.trim();
    const vapidSubject = Deno.env.get('VAPID_SUBJECT')?.trim() ?? '';

    if (!vapidPublic || !vapidPrivate || !isValidVapidSubject(vapidSubject)) {
      return new Response(
        JSON.stringify({
          ok: true,
          inAppSent: !missingEventTypeCol || eventType === 'departed',
          pushSkipped: true,
          eventType,
          reason:
            'VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT (mailto:... or https://...) must be set as Supabase secrets.',
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Atomically claim once-per-(trip, event_type) push sending so duplicate calls never resend
    let claimQuery = admin
      .from('trip_notifications')
      .update({ push_sent_at: new Date().toISOString() })
      .eq('trip_id', trip.id)
      .is('push_sent_at', null);

    if (!missingEventTypeCol) {
      claimQuery = claimQuery.eq('event_type', eventType);
    }

    const claimRes = await claimQuery.select('id');

    if (claimRes.error) {
      return new Response(
        JSON.stringify({
          error:
            'trip_notifications push columns missing. Run 015_trip_push_once_per_trip.sql and 019_bus_arrival_and_departure_notifications.sql.',
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!claimRes.data || claimRes.data.length === 0) {
      return new Response(
        JSON.stringify({
          ok: true,
          inAppSent: true,
          alreadySent: true,
          eventType,
          sent: 0,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

    const RECIPIENT_ROLES = new Set([
      'student',
      'coordinator',
      'bus_coordinator',
      'warden',
    ]);

    // Load ALL active students, bus coordinators & wardens and ALL subscribed devices
    // (paginated past Supabase's 1000-row default).
    const [profiles, deactivatedAll, allSubs] = await Promise.all([
      fetchAllRows<{ id: string; role: string | null }>((from, to) =>
        admin
          .from('profiles')
          .select('id, role')
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<{ user_id: string }>((from, to) =>
        admin
          .from('deactivated_users')
          .select('user_id')
          .order('user_id', { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<PushSubRow>((from, to) =>
        admin
          .from('push_subscriptions')
          .select('id, user_id, endpoint, p256dh, auth')
          .order('id', { ascending: true })
          .range(from, to)
      ),
    ]);

    const roleById = new Map<string, string>(
      profiles.map((p) => [p.id, (p.role ?? '').trim().toLowerCase()])
    );
    const activeRecipientIds = new Set<string>(
      profiles
        .filter((p) => RECIPIENT_ROLES.has(roleById.get(p.id) ?? ''))
        .map((p) => p.id)
    );
    for (const d of deactivatedAll) {
      activeRecipientIds.delete(d.user_id);
    }

    // Send to EVERY subscribed device of every active recipient (multiple devices per user supported)
    const targets = allSubs.filter((s) => activeRecipientIds.has(s.user_id));

    const payload = JSON.stringify({
      title,
      body: bodyText,
      url: '/student/bus',
      routeCode: trip.route_code,
      tripId: trip.id,
      direction: trip.direction,
      eventType,
    });

    let sent = 0;
    let failed = 0;
    const staleIds: string[] = [];

    // Continue even if individual device sends fail
    await Promise.allSettled(
      targets.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
            { TTL: 300 }
          );
          sent += 1;
        } catch (err: unknown) {
          failed += 1;
          const statusCode = getPushStatusCode(err);
          if (statusCode === 404 || statusCode === 410) {
            staleIds.push(sub.id);
          }
        }
      })
    );

    const removedStale =
      staleIds.length > 0 ? await deleteStaleSubscriptions(admin, staleIds) : 0;

    let statsQuery = admin
      .from('trip_notifications')
      .update({
        push_sent_count: sent,
        push_failed_count: failed,
      })
      .eq('trip_id', trip.id);
    if (!missingEventTypeCol) {
      statsQuery = statsQuery.eq('event_type', eventType);
    }
    await statsQuery;

    return new Response(
      JSON.stringify({
        ok: true,
        inAppSent: true,
        alreadySent: false,
        sent,
        failed,
        removedStale,
        totalDevicesTargeted: targets.length,
        uniqueUsersTargeted: new Set(targets.map((t) => t.user_id)).size,
        uniqueStudentsTargeted: new Set(
          targets
            .filter((t) => roleById.get(t.user_id) === 'student')
            .map((t) => t.user_id)
        ).size,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch {
    return new Response(
      JSON.stringify({ error: 'Unexpected error while sending trip alerts.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
