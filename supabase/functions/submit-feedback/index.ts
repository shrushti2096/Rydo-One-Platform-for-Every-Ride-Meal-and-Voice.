// Supabase Edge Function: submit-feedback
// Deploy with: supabase functions deploy submit-feedback --no-verify-jwt
//
// Privacy & security rules:
//   - NEVER reads, forwards, stores, or logs Authorization headers, cookies,
//     user IDs, emails, or IP addresses.
//   - Validates topic, rating (1-5 integer), and message length (10-1000 chars).
//   - Writes to public.feedback using SUPABASE_SERVICE_ROLE_KEY so direct client
//     inserts remain blocked by RLS.
//
// Required server-side secrets (set automatically by Supabase):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Optional:
//   ALLOWED_ORIGINS (comma-separated list of allowed origins)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ALLOWED_CATEGORIES = new Set([
  'Mess',
  'Bus / Transport',
  'Cleanliness',
  'Hostel Facilities',
  'General',
]);

const MIN_MESSAGE_LENGTH = 10;
const MAX_MESSAGE_LENGTH = 1000;

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const allowOrigin =
    configured.length === 0
      ? origin || '*'
      : configured.includes(origin)
        ? origin
        : configured[0];

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'apikey, content-type, x-client-info',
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
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, corsHeaders);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(
      { error: 'Feedback service is not configured on the server.' },
      500,
      corsHeaders
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400, corsHeaders);
  }

  const category =
    typeof body.category === 'string' ? body.category.trim() : '';
  if (!ALLOWED_CATEGORIES.has(category)) {
    return jsonResponse(
      { error: 'Please choose a valid feedback topic.' },
      400,
      corsHeaders
    );
  }

  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return jsonResponse(
      { error: 'Please provide a whole-number rating between 1 and 5.' },
      400,
      corsHeaders
    );
  }

  const message =
    typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length < MIN_MESSAGE_LENGTH) {
    return jsonResponse(
      { error: `Please write at least ${MIN_MESSAGE_LENGTH} characters.` },
      400,
      corsHeaders
    );
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return jsonResponse(
      { error: `Feedback must be ${MAX_MESSAGE_LENGTH} characters or fewer.` },
      400,
      corsHeaders
    );
  }

  // Strictly anonymous insert: never include identity headers, emails, or user IDs.
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await adminClient
    .from('feedback')
    .insert({
      category,
      rating,
      message,
    })
    .select('id')
    .single();

  if (error) {
    return jsonResponse(
      { error: 'Could not save feedback right now. Please try again.' },
      500,
      corsHeaders
    );
  }

  return jsonResponse({ ok: true, id: data?.id ?? null }, 201, corsHeaders);
});
