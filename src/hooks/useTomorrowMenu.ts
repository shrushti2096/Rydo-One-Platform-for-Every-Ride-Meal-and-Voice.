import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildMenuNotificationSummary,
  getTomorrowIstDate,
  getTomorrowIstWeekdayName,
  isMissingTableError,
  selectMenuRowsForDate,
  type RawMenuNotificationRow,
  type TomorrowMenuSummary,
} from '../lib/mess';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

const BROADCAST_CHANNEL = 'rydo-menu-alerts';
const BROADCAST_EVENT = 'tomorrow_menu_published';

interface UseTomorrowMenuOptions {
  enabled: boolean;
  /** Optional key suffix so multiple mounted subscribers use distinct Supabase channel names. */
  channelKey?: string;
  /** Fired only when a real-time update brings a new/changed tomorrow menu (never on initial load). */
  onLiveUpdate?: (summary: TomorrowMenuSummary) => void;
}

export async function broadcastTomorrowMenuPublished(menuDate: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    const channel = supabase.channel(BROADCAST_CHANNEL);
    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 1200);
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          window.clearTimeout(timeout);
          resolve();
        }
      });
    });
    await channel.send({
      type: 'broadcast',
      event: BROADCAST_EVENT,
      payload: { menuDate, sentAt: new Date().toISOString() },
    });
    await supabase.removeChannel(channel);
  } catch {
    // Database postgres_changes remains the primary real-time path.
  }
}

export function useTomorrowMenu({
  enabled,
  channelKey = 'default',
  onLiveUpdate,
}: UseTomorrowMenuOptions) {
  const [summary, setSummary] = useState<TomorrowMenuSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);

  const lastFingerprintRef = useRef<string | null>(null);
  const initialLoadedRef = useRef<boolean>(false);
  const onLiveUpdateRef = useRef(onLiveUpdate);
  onLiveUpdateRef.current = onLiveUpdate;

  const fetchTomorrowMenu = useCallback(async (isLiveEvent = false) => {
    if (!isSupabaseConfigured || !enabled) {
      setSummary(null);
      setLoading(false);
      return;
    }

    if (!isLiveEvent && !initialLoadedRef.current) {
      setLoading(true);
    }
    setError(null);

    try {
      const targetDate = getTomorrowIstDate();
      const targetWeekday = getTomorrowIstWeekdayName();

      const { data, error: queryErr } = await supabase
        .from('mess_menu')
        .select('id, menu_date, day_of_week, meal_type, dish_name, is_veg')
        .order('meal_type', { ascending: true })
        .order('dish_name', { ascending: true });

      if (queryErr) {
        if (isMissingTableError(queryErr)) {
          setSummary(null);
          lastFingerprintRef.current = null;
          initialLoadedRef.current = true;
          return;
        }
        setError(queryErr.message || "Could not load tomorrow's mess menu.");
        return;
      }

      const rows = (data ?? []) as RawMenuNotificationRow[];
      const matched = selectMenuRowsForDate(rows, targetDate, targetWeekday);
      const nextSummary = buildMenuNotificationSummary(matched, targetDate);
      const prevFingerprint = lastFingerprintRef.current;

      setSummary(nextSummary);
      lastFingerprintRef.current = nextSummary?.fingerprint ?? null;

      if (
        isLiveEvent &&
        initialLoadedRef.current &&
        nextSummary &&
        nextSummary.fingerprint !== prevFingerprint
      ) {
        onLiveUpdateRef.current?.(nextSummary);
      }

      initialLoadedRef.current = true;
    } catch {
      setError("Unable to reach Supabase for tomorrow's menu.");
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    initialLoadedRef.current = false;
    lastFingerprintRef.current = null;
    if (!enabled) {
      setSummary(null);
      setLoading(false);
      return;
    }
    void fetchTomorrowMenu(false);
  }, [enabled, fetchTomorrowMenu]);

  useEffect(() => {
    if (!enabled || !isSupabaseConfigured) return;

    let debounceTimer: number | null = null;
    const scheduleLiveReload = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      // Wait briefly so batch inserts for Breakfast/Lunch/Snacks/Dinner arrive in ONE alert.
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void fetchTomorrowMenu(true);
      }, 650);
    };

    const dbChannel = supabase
      .channel(`tomorrow-menu-db-${channelKey}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mess_menu' },
        scheduleLiveReload
      )
      .subscribe();

    const broadcastChannel = supabase
      .channel(`${BROADCAST_CHANNEL}`)
      .on('broadcast', { event: BROADCAST_EVENT }, (msg) => {
        const sentDate =
          typeof msg?.payload?.menuDate === 'string'
            ? msg.payload.menuDate.slice(0, 10)
            : '';
        if (!sentDate || sentDate === getTomorrowIstDate()) {
          scheduleLiveReload();
        }
      })
      .subscribe();

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      void supabase.removeChannel(dbChannel);
      void supabase.removeChannel(broadcastChannel);
    };
  }, [enabled, channelKey, fetchTomorrowMenu]);

  return {
    summary,
    loading,
    error,
    refresh: () => fetchTomorrowMenu(false),
  };
}
