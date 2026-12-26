import { createClient } from '@supabase/supabase-js';

function normalizeEnvValue(raw: string | undefined, keyName: string): string {
  let value = (raw ?? '').trim();
  // Strip accidental surrounding quotes.
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  // Strip accidental duplicated "KEY_NAME=" prefix if pasted into a secret value.
  const prefix = `${keyName}=`;
  if (value.startsWith(prefix)) {
    value = value.slice(prefix.length).trim();
  }
  return value;
}

function isValidHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const normalizedUrl = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_URL,
  'VITE_SUPABASE_URL'
).replace(/\/+$/, '');

const normalizedAnonKey = normalizeEnvValue(
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  'VITE_SUPABASE_ANON_KEY'
);

const hasValidUrl = isValidHttpUrl(normalizedUrl);

export const supabaseConfig = {
  url: hasValidUrl ? normalizedUrl : '',
  anonKey: normalizedAnonKey,
};

export const isSupabaseConfigured = Boolean(
  hasValidUrl && supabaseConfig.anonKey
);

// Use safe fallback placeholders only to avoid crashing at module load when env vars are missing/invalid;
// UI flows check isSupabaseConfigured before calling auth/database methods.
export const supabase = createClient(
  hasValidUrl ? supabaseConfig.url : 'http://localhost:54321',
  supabaseConfig.anonKey || 'missing-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);
