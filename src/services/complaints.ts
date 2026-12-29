import { supabase, supabaseConfig } from '../lib/supabase';

export interface SubmitComplaintPayload {
  title: string;
  description: string;
  category: string;
  priority: 'normal' | 'urgent';
  location?: string | null;
  isPublic?: boolean;
  isSensitive?: boolean;
}

/** Submits a complaint through the submit-complaint Edge Function (anonymous; no JWT sent). */
export async function submitComplaint(payload: SubmitComplaintPayload) {
  const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
  const anonKey = supabaseConfig.anonKey;
  if (!baseUrl || !anonKey) {
    throw new Error('Complaint service is not configured.');
  }
  return fetch(`${baseUrl}/functions/v1/submit-complaint`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
    },
    body: JSON.stringify(payload),
  });
}

/** Tracks a complaint by secret tracking code via the track-complaint Edge Function. */
export async function trackComplaintByCode(trackingCode: string) {
  const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
  const anonKey = supabaseConfig.anonKey;
  if (!baseUrl || !anonKey) {
    throw new Error('Complaint tracking service is not configured.');
  }
  return fetch(`${baseUrl}/functions/v1/track-complaint`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
    },
    body: JSON.stringify({ trackingCode }),
  });
}

export async function fetchPublicComplaints() {
  return supabase
    .from('complaints')
    .select(
      'id, title, description, category, priority, location, status, is_public, approved, is_sensitive, created_at, updated_at'
    )
    .eq('is_public', true)
    .eq('approved', true)
    .eq('is_sensitive', false)
    .order('created_at', { ascending: false });
}

export async function fetchComplaintReplies(complaintId: string) {
  return supabase
    .from('complaint_replies')
    .select('id, complaint_id, author_role, message, created_at')
    .eq('complaint_id', complaintId)
    .order('created_at', { ascending: true });
}
