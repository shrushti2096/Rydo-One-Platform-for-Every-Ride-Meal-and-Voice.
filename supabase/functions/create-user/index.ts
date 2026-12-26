// Supabase Edge Function: create-user
// Admin-only endpoint to create students or staff and assign their role in public.profiles.
// Required server-side secrets (configured automatically or via `supabase secrets set`):
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// Optional:
//   ALLOWED_ORIGINS (comma-separated list of allowed web origins)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ALLOWED_ROLES = new Set([
  'student',
  'driver',
  'mess',
  'coordinator',
  'warden',
  'admin',
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const allowOrigin =
    configured.length === 0
      ? origin || 'http://localhost:3000'
      : configured.includes(origin)
        ? origin
        : configured[0];

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, corsHeaders);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse(
      { error: 'Server environment is missing Supabase configuration.' },
      500,
      corsHeaders
    );
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Authentication required.' }, 401, corsHeaders);
  }

  // Verify the caller's identity using their JWT.
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const {
    data: { user: caller },
    error: callerError,
  } = await callerClient.auth.getUser();

  if (callerError || !caller) {
    return jsonResponse({ error: 'Invalid or expired session.' }, 401, corsHeaders);
  }

  // Verify the caller has the admin role in public.profiles.
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerProfile, error: profileError } = await adminClient
    .from('profiles')
    .select('role')
    .eq('id', caller.id)
    .maybeSingle();

  if (profileError || callerProfile?.role?.toLowerCase() !== 'admin') {
    return jsonResponse(
      { error: 'Only admins can create user accounts.' },
      403,
      corsHeaders
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400, corsHeaders);
  }

  const fullName =
    typeof payload.full_name === 'string' ? payload.full_name.trim() : '';
  const email =
    typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  const role =
    typeof payload.role === 'string' ? payload.role.trim().toLowerCase() : '';
  const studentId =
    typeof payload.student_id === 'string' && payload.student_id.trim()
      ? payload.student_id.trim()
      : null;
  const hostel =
    typeof payload.hostel === 'string' && payload.hostel.trim()
      ? payload.hostel.trim()
      : null;
  const roomNumber =
    typeof payload.room_number === 'string' && payload.room_number.trim()
      ? payload.room_number.trim()
      : null;
  const phone =
    typeof payload.phone === 'string' && payload.phone.trim()
      ? payload.phone.trim()
      : null;

  if (!fullName) {
    return jsonResponse({ error: 'Full name is required.' }, 400, corsHeaders);
  }
  if (!EMAIL_PATTERN.test(email)) {
    return jsonResponse(
      { error: 'A valid email address is required.' },
      400,
      corsHeaders
    );
  }
  if (password.length < 8) {
    return jsonResponse(
      { error: 'Password must be at least 8 characters long.' },
      400,
      corsHeaders
    );
  }
  if (!ALLOWED_ROLES.has(role)) {
    return jsonResponse({ error: 'Invalid role selected.' }, 400, corsHeaders);
  }

  const { data: created, error: createError } =
    await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        role,
      },
    });

  if (createError || !created.user) {
    return jsonResponse(
      { error: createError?.message || 'Could not create auth user.' },
      400,
      corsHeaders
    );
  }

  const { error: upsertError } = await adminClient.from('profiles').upsert(
    {
      id: created.user.id,
      full_name: fullName,
      role,
      student_id: studentId,
      hostel,
      room_number: roomNumber,
      phone,
    },
    { onConflict: 'id' }
  );

  if (upsertError) {
    // Clean up auth user if profile row failed so state stays consistent.
    await adminClient.auth.admin.deleteUser(created.user.id).catch(() => undefined);
    return jsonResponse(
      { error: upsertError.message || 'Could not save user profile.' },
      500,
      corsHeaders
    );
  }

  return jsonResponse(
    {
      user: {
        id: created.user.id,
        full_name: fullName,
        role,
        student_id: studentId,
        hostel,
        room_number: roomNumber,
        phone,
      },
    },
    201,
    corsHeaders
  );
});
