// Supabase Edge Function: submit-complaint
// Deploy with: supabase functions deploy submit-complaint --no-verify-jwt
//
// Privacy & security rules:
//   - NEVER reads, forwards, stores, or logs Authorization headers, user IDs, emails, or IP addresses.
//   - Generates a cryptographically random secret tracking code (SH-XXXX-XXXX-XXXX).
//   - Stores ONLY the SHA-256 hash (tracking_code_hash) in public.complaints.
//   - Public complaints start unapproved (approved = null, is_public = false) until a warden/staff approves them.
//     Wait: we store requested visibility via is_sensitive = false (eligible for approval) vs is_sensitive = true (warden-only).
//     Specifically:
//       - Public request:    is_sensitive = false, is_public = true,  approved = null  (awaiting approval; hidden by RLS until approved = true)
//       - Sensitive request: is_sensitive = true,  is_public = false, approved = null  (visible ONLY to warden + writer via secret code)
//
// Required server-side secrets (automatically set on Supabase):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Optional:
//   ALLOWED_ORIGINS (comma-separated allowed origins)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ALLOWED_PRIORITIES = new Set(['normal', 'urgent']);
const ALLOWED_CATEGORIES = new Set([
  'Electrical',
  'Plumbing / Water',
  'Room / Furniture',
  'Cleanliness',
  'Wi-Fi / Network',
  'Mess / Food',
  'Bus / Transport',
  'Safety / Other',
  'Sensitive / Private',
]);
const SENSITIVE_CATEGORY_PATTERN =
  /\b(sensitive|private|harass|ragging|bully|abuse|assault|medical|mental|personal)\b/i;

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

function generateSecretCode(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let chars = '';
  for (let i = 0; i < bytes.length; i += 1) {
    chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `SH-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value.trim().toUpperCase());
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(
      { error: 'Server environment is missing Supabase configuration.' },
      500,
      corsHeaders
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON body.' }, 400, corsHeaders);
  }

  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const description =
    typeof payload.description === 'string' ? payload.description.trim() : '';
  const rawCategory =
    typeof payload.category === 'string' ? payload.category.trim() : '';
  const category = ALLOWED_CATEGORIES.has(rawCategory)
    ? rawCategory
    : 'Safety / Other';
  const rawPriority =
    typeof payload.priority === 'string'
      ? payload.priority.trim().toLowerCase()
      : 'normal';
  const priority = ALLOWED_PRIORITIES.has(rawPriority) ? rawPriority : 'normal';
  const location =
    typeof payload.location === 'string' && payload.location.trim()
      ? payload.location.trim().slice(0, 120)
      : null;

  // Determine whether the complaint is sensitive/private.
  const requestedSensitive =
    payload.visibility === 'sensitive' ||
    payload.is_sensitive === true ||
    payload.is_public === false;
  const isSensitive =
    requestedSensitive || SENSITIVE_CATEGORY_PATTERN.test(category);

  if (!title || title.length > 120) {
    return jsonResponse(
      { error: 'Please provide a subject (1 to 120 characters).' },
      400,
      corsHeaders
    );
  }

  if (description.length < 3 || description.length > 2000) {
    return jsonResponse(
      { error: 'Please provide details (3 to 2000 characters).' },
      400,
      corsHeaders
    );
  }

  // Strictly DO NOT pass any user Authorization header or log request data.
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Try up to 3 times in the astronomically unlikely case of a hash collision.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const trackingCode = generateSecretCode();
    const trackingCodeHash = await sha256Hex(trackingCode);
    const nowIso = new Date().toISOString();

    const { data, error } = await adminClient
      .from('complaints')
      .insert({
        tracking_code_hash: trackingCodeHash,
        title,
        description,
        category,
        priority,
        location,
        status: 'pending',
        resolution_note: null,
        // Public requests still require approved = true before appearing on Complaint Board (enforced by RLS).
        is_sensitive: isSensitive,
        is_public: !isSensitive,
        approved: null,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select('status, is_sensitive, created_at')
      .single();

    if (!error && data) {
      return jsonResponse(
        {
          tracking_code: trackingCode,
          status: data.status,
          visibility: data.is_sensitive ? 'sensitive' : 'public_pending_approval',
          created_at: data.created_at,
        },
        201,
        corsHeaders
      );
    }

    // Retry only on unique constraint violation.
    if (error?.code !== '23505') {
      const code = error?.code ?? '';
      let message = 'Could not save complaint. Please try again.';
      if (code === '42P01' || code === 'PGRST205') {
        message =
          'The public.complaints table does not exist yet. Run 004_complaints.sql in Supabase SQL Editor.';
      } else if (code === '42703' || code === 'PGRST204') {
        message =
          'The public.complaints table is missing required columns (like tracking_code_hash or is_sensitive). Re-run 004_complaints.sql.';
      } else if (code === '23514' || code === '23502') {
        message =
          'Complaint failed a database constraint. Check that 004_complaints.sql matches the latest schema.';
      } else if (error?.message) {
        message = error.message;
      }
      return jsonResponse({ error: message, code }, 500, corsHeaders);
    }
  }

  return jsonResponse(
    { error: 'Could not generate a unique tracking code. Please retry.' },
    500,
    corsHeaders
  );
});
