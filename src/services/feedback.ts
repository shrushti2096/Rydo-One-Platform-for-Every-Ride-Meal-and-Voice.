import { supabase, supabaseConfig } from '../lib/supabase';

export interface SubmitFeedbackPayload {
  category: string;
  rating: number;
  message: string;
}

/** Strictly anonymous feedback submission via Edge Function only (never sends user identity or JWT). */
export async function submitAnonymousFeedback(payload: SubmitFeedbackPayload) {
  const baseUrl = supabaseConfig.url.replace(/\/+$/, '');
  const anonKey = supabaseConfig.anonKey;
  if (!baseUrl || !anonKey) {
    throw new Error('Feedback service is not configured.');
  }
  return fetch(`${baseUrl}/functions/v1/submit-feedback`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
    },
    body: JSON.stringify(payload),
  });
}

export async function fetchFeedbackEntries() {
  return supabase
    .from('feedback')
    .select('id, category, rating, message, created_at')
    .order('created_at', { ascending: false });
}

export async function fetchLatestFeedbackSummary(category: 'mess' | 'bus' | 'general') {
  return supabase
    .from('feedback_summaries')
    .select(
      'id, category, date_from, date_to, overview, main_issues, positive_points, suggested_actions, comments_analyzed, total_matching, omitted_count, truncated_count, generated_at'
    )
    .eq('category', category)
    .order('generated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
}

export async function invokeSummarizeFeedback(dateFrom: string, dateTo: string) {
  return supabase.functions.invoke('summarize-feedback', {
    body: { dateFrom, dateTo },
  });
}
