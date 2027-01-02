import { isSupabaseConfigured, supabase } from './supabase';

export type PushSupportState =
  | 'supported'
  | 'unsupported'
  | 'missing-vapid'
  | 'denied'
  | 'granted';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

let cachedRemoteVapidKey = '';

export function getVapidPublicKey(): string {
  return (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim() || cachedRemoteVapidKey;
}

async function resolveVapidPublicKey(): Promise<string> {
  const existing = getVapidPublicKey();
  if (existing) return existing;
  if (!isSupabaseConfigured) return '';

  try {
    const { data, error } = await supabase.functions.invoke('send-trip-push', {
      method: 'GET',
    });
    const remoteKey =
      !error && typeof data?.vapidPublicKey === 'string'
        ? data.vapidPublicKey.trim()
        : '';
    if (remoteKey) {
      cachedRemoteVapidKey = remoteKey;
      return remoteKey;
    }
  } catch {
    // Fall back to empty string so UI displays a clear configuration message.
  }
  return '';
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getPushState(): PushSupportState {
  if (!isWebPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (!getVapidPublicKey() && !isSupabaseConfigured) return 'missing-vapid';
  if (Notification.permission === 'granted') return 'granted';
  return 'supported';
}

function keysMatch(
  existingKey: ArrayBuffer | null | undefined,
  expectedKey: Uint8Array<ArrayBuffer>
): boolean {
  if (!existingKey) return false;
  const existingBytes = new Uint8Array(existingKey);
  if (existingBytes.length !== expectedKey.length) return false;
  for (let i = 0; i < existingBytes.length; i += 1) {
    if (existingBytes[i] !== expectedKey[i]) return false;
  }
  return true;
}

export async function enableBusPushNotifications(userId: string): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      message: 'This browser does not support Web Push notifications.',
    };
  }
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      message: 'Supabase is not configured.',
    };
  }

  // Request permission inside the user click gesture before any network call.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message:
        permission === 'denied'
          ? 'Notifications are blocked in browser settings. In-app live alerts still work.'
          : 'Notification permission was dismissed.',
    };
  }

  const vapidPublicKey = await resolveVapidPublicKey();
  if (!vapidPublicKey) {
    return {
      ok: false,
      message:
        'Browser alerts enabled, but VAPID_PUBLIC_KEY is not configured yet for closed-tab push notifications.',
    };
  }

  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;

  const expectedServerKey = urlBase64ToUint8Array(vapidPublicKey);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !keysMatch(subscription.options.applicationServerKey, expectedServerKey)) {
    // Key rotated since this browser subscribed; replace the stale subscription.
    await subscription.unsubscribe().catch(() => {});
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedServerKey,
    });
  }

  const json = subscription.toJSON();
  const endpoint = json.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    return {
      ok: false,
      message: 'Could not read push subscription keys from browser.',
    };
  }

  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint,
      p256dh,
      auth,
      user_agent: navigator.userAgent.slice(0, 240),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' }
  );

  if (error) {
    return {
      ok: false,
      message: error.message || 'Could not save push subscription.',
    };
  }

  return {
    ok: true,
    message: 'Notifications enabled. You will be alerted when a bus departs or arrives.',
  };
}

export async function isAlreadySubscribedToPush(): Promise<boolean> {
  if (!isWebPushSupported()) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!reg) return false;
    const sub = await reg.pushManager.getSubscription();
    return Boolean(sub);
  } catch {
    return false;
  }
}

export async function disableBusPushNotifications(userId?: string): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!isWebPushSupported()) {
    return { ok: true, message: 'Notifications disabled.' };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      const endpoint = sub.endpoint;
      if (isSupabaseConfigured) {
        const query = supabase
          .from('push_subscriptions')
          .delete()
          .eq('endpoint', endpoint);
        if (userId) {
          await query.eq('user_id', userId);
        } else {
          await query;
        }
      }
      await sub.unsubscribe().catch(() => {});
    }
  } catch {
    // Never block user sign-out or toggle UI on push cleanup errors.
  }
  return { ok: true, message: 'Push notifications turned off for this browser.' };
}
