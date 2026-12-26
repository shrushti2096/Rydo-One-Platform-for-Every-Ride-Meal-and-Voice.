// Supabase Edge Function: track-complaint
// Deploy with: supabase functions deploy track-complaint --no-verify-jwt
//
// Privacy & security rules:
//   - NEVER reads, stores, or logs Authorization headers, user IDs, emails, IP addresses, or secret codes.
//   - Hashes the supplied tracking_code with SHA-256 and looks up ONLY tracking_code_hash.
//   - Returns that single complaint (without tracking_code_hash) plus official role-only replies.
//
// Required server-side secrets (automatically set on Supabase):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Optional:
//   ALLOWED_ORIGINS (comma-separated allowed origins)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CODE_PATTERN = /^SH-[A-Z0-9]{4}-[A-Z0-9]{4}(?:-[A-Z0-9]{4})?$/;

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

  const rawCode =
    typeof payload.tracking_code === 'string'
      ? payload.tracking_code.trim().toUpperCase()
      : '';

  if (!CODE_PATTERN.test(rawCode)) {
    return jsonResponse(
      { error: 'Invalid tracking code format. Expected SH-XXXX-XXXX-XXXX.' },
      400,
      corsHeaders
    );
  }

  const trackingCodeHash = await sha256Hex(rawCode);

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Never select or return tracking_code_hash or internal identifiers.
  const { data: complaint, error } = await adminClient
    .from('complaints')
    .select(
      'id, title, description, category, priority, location, status, resolution_note, is_public, approved, is_sensitive, rejection_reason, created_at, updated_at'
    )
    .eq('tracking_code_hash', trackingCodeHash)
    .maybeSingle();

  if (error) {
    const code = error.code ?? '';
    let message = 'Could not look up complaint right now.';
    if (code === '42P01' || code === 'PGRST205') {
      message =
        'The public.complaints table does not exist yet. Run 004_complaints.sql in Supabase SQL Editor.';
    } else if (code === '42703' || code === 'PGRST204') {
      message =
        'The public.complaints table is missing tracking_code_hash. Re-run 004_complaints.sql in Supabase SQL Editor.';
    } else if (error.message) {
      message = error.message;
    }
    return jsonResponse({ error: message, code }, 500, corsHeaders);
  }

  if (!complaint) {
    return jsonResponse(
      { error: 'No complaint found for that secret tracking code.' },
      404,
      corsHeaders
    );
  }

  // Fetch official role-only replies (no personal names or user IDs).
  const { data: repliesData } = await adminClient
    .from('complaint_replies')
    .select('id, responder_role, message, created_at')
    .eq('complaint_id', complaint.id)
    .order('created_at', { ascending: true });

  return jsonResponse(
    {
      complaint: {
        title: complaint.title,
        description: complaint.description,
        category: complaint.category,
        priority: complaint.priority,
        location: complaint.location,
        status: complaint.status,
        resolution_note: complaint.resolution_note,
        is_public: complaint.is_public,
        approved: complaint.approved,
        is_sensitive: complaint.is_sensitive,
        rejection_reason: complaint.rejection_reason,
        created_at: complaint.created_at,
        updated_at: complaint.updated_at,
      },
      replies: Array.isArray(repliesData) ? repliesData : [],
    },
    200,
    corsHeaders
  );
});
