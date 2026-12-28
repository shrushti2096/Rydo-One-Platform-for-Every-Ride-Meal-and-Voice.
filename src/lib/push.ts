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

export function getVapidPublicKey(): string {
  return (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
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
  if (!getVapidPublicKey()) return 'missing-vapid';
  if (Notification.permission === 'granted') return 'granted';
  return 'supported';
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

  const vapidPublicKey = getVapidPublicKey();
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

  if (!vapidPublicKey) {
    return {
      ok: false,
      message:
        'Browser alerts enabled, but VITE_VAPID_PUBLIC_KEY is not configured yet for closed-tab push notifications.',
    };
  }

  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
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
    message: 'Notifications enabled. You will be alerted when a bus trip starts.',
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
