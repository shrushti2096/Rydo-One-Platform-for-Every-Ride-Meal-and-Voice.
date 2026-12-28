// Location tracking abstraction for Rydo Driver App:
// - When running inside Capacitor Android with @capacitor-community/background-geolocation,
//   continues streaming GPS updates while the screen is locked / app is backgrounded.
// - On standard web browsers, falls back cleanly to navigator.geolocation.watchPosition.
//
// Accessing the plugin via window.Capacitor.Plugins avoids hard-bundling native-only
// modules into the web build while remaining fully compatible with Capacitor Android.

export interface TrackedPosition {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  timestamp: number;
  source: 'capacitor-background' | 'browser-geolocation';
}

interface BackgroundLocationResult {
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  bearing?: number | null;
  time?: number | null;
}

interface BackgroundGeolocationPlugin {
  addWatcher(
    options: {
      backgroundMessage: string;
      backgroundTitle: string;
      requestPermissions: boolean;
      stale: boolean;
      distanceFilter: number;
    },
    callback: (
      location?: BackgroundLocationResult,
      error?: { code?: string; message?: string }
    ) => void
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
  openSettings?(): Promise<void>;
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
  Plugins?: {
    BackgroundGeolocation?: BackgroundGeolocationPlugin;
  };
}

function getCapacitorBridge(): CapacitorBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { Capacitor?: CapacitorBridge };
  return w.Capacitor ?? null;
}

export function isNativeBackgroundGpsAvailable(): boolean {
  const cap = getCapacitorBridge();
  return Boolean(
    cap?.isNativePlatform?.() && cap.Plugins?.BackgroundGeolocation?.addWatcher
  );
}

export async function startLocationWatcher(
  onPosition: (pos: TrackedPosition) => void,
  onError: (message: string, permissionDenied: boolean) => void
): Promise<{ mode: 'capacitor-background' | 'browser-geolocation'; stop: () => Promise<void> }> {
  const cap = getCapacitorBridge();
  const bgPlugin = cap?.Plugins?.BackgroundGeolocation;

  if (cap?.isNativePlatform?.() && bgPlugin?.addWatcher) {
    const watcherId = await bgPlugin.addWatcher(
      {
        backgroundTitle: 'Rydo live trip active',
        backgroundMessage: 'Sharing bus location every 5–10 seconds with students.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 5,
      },
      (location, err) => {
        if (err) {
          const denied = err.code === 'NOT_AUTHORIZED';
          onError(
            denied
              ? 'Location permission denied. Enable "Allow all the time" for background trip tracking.'
              : err.message || 'Background GPS error.',
            denied
          );
          return;
        }
        if (!location) return;
        onPosition({
          latitude: location.latitude,
          longitude: location.longitude,
          accuracy: typeof location.accuracy === 'number' ? location.accuracy : null,
          speed: typeof location.speed === 'number' ? location.speed : null,
          heading: typeof location.bearing === 'number' ? location.bearing : null,
          timestamp: typeof location.time === 'number' ? location.time : Date.now(),
          source: 'capacitor-background',
        });
      }
    );

    return {
      mode: 'capacitor-background',
      stop: async () => {
        try {
          await bgPlugin.removeWatcher({ id: watcherId });
        } catch {
          // Ignore cleanup errors on unmount
        }
      },
    };
  }

  // Standard web browser fallback
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('GPS location is not supported on this device/browser.');
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      onPosition({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
        speed:
          pos.coords.speed !== null && Number.isFinite(pos.coords.speed)
            ? pos.coords.speed
            : null,
        heading:
          pos.coords.heading !== null && Number.isFinite(pos.coords.heading)
            ? pos.coords.heading
            : null,
        timestamp: pos.timestamp || Date.now(),
        source: 'browser-geolocation',
      });
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        onError(
          'Location permission denied. Allow GPS access in your browser settings to share live bus location.',
          true
        );
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        onError('GPS signal unavailable right now. Move outdoors or check device location.', false);
      } else {
        onError('Waiting for GPS fix (timed out).', false);
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 3000,
      timeout: 15_000,
    }
  );

  return {
    mode: 'browser-geolocation',
    stop: async () => {
      navigator.geolocation.clearWatch(watchId);
    },
  };
}
