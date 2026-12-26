import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import { AlertCircle, Bus, Check, MapPin } from 'lucide-react';
import type { BusLocation } from '../types';

export interface BusStopPoint {
  routeCode: string;
  stopOrder: number;
  name: string;
  latitude: number;
  longitude: number;
}

interface BusMapProps {
  stops?: BusStopPoint[];
  selectedStopOrder?: number | null;
  confirmedStopOrder?: number | null;
  location?: BusLocation | null;
  routeCode?: string;
  followLocation?: boolean;
  onSelectStop?: (stop: BusStopPoint) => void;
}

const DEFAULT_CENTER = { lat: 12.974, lng: 77.596 };

function RoutePolyline({ stops }: { stops: BusStopPoint[] }) {
  const map = useMap();
  const polylineRef = useRef<google.maps.Polyline | null>(null);

  useEffect(() => {
    if (!map) return;

    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }

    if (stops.length >= 2) {
      const path = stops.map((s) => ({ lat: s.latitude, lng: s.longitude }));
      polylineRef.current = new google.maps.Polyline({
        path,
        geodesic: true,
        strokeColor: '#4338ca',
        strokeOpacity: 0.85,
        strokeWeight: 4,
      });
      polylineRef.current.setMap(map);
    }

    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [map, stops]);

  return null;
}

function MapBoundsController({
  stops,
  location,
  selectedStop,
  followLocation,
}: {
  stops: BusStopPoint[];
  location?: BusLocation | null;
  selectedStop: BusStopPoint | null;
  followLocation?: boolean;
}) {
  const map = useMap();
  const lastFittedKeyRef = useRef<string>('');
  const centeredFirstLocationRef = useRef<boolean>(false);

  const stopsBoundsKey = useMemo(() => {
    return stops
      .map((s) => `${s.routeCode}:${s.stopOrder}:${s.latitude.toFixed(4)},${s.longitude.toFixed(4)}`)
      .join('|');
  }, [stops]);

  useEffect(() => {
    if (!map) return;
    if (stops.length === 0) return;
    if (lastFittedKeyRef.current === stopsBoundsKey) return;
    lastFittedKeyRef.current = stopsBoundsKey;

    const bounds = new google.maps.LatLngBounds();
    for (const stop of stops) {
      bounds.extend({ lat: stop.latitude, lng: stop.longitude });
    }
    if (location) {
      bounds.extend({ lat: location.latitude, lng: location.longitude });
      centeredFirstLocationRef.current = true;
    }

    if (stops.length === 1 && !location) {
      map.setCenter({ lat: stops[0].latitude, lng: stops[0].longitude });
      map.setZoom(16);
    } else {
      map.fitBounds(bounds, 56);
    }
  }, [map, stopsBoundsKey, stops, location]);

  // If no stops exist yet, center on the first live location fix.
  useEffect(() => {
    if (!map || !location) return;
    if (stops.length === 0 && !centeredFirstLocationRef.current) {
      centeredFirstLocationRef.current = true;
      map.setCenter({ lat: location.latitude, lng: location.longitude });
      map.setZoom(16);
      return;
    }
    if (followLocation) {
      map.panTo({ lat: location.latitude, lng: location.longitude });
    }
  }, [map, location, stops.length, followLocation]);

  useEffect(() => {
    if (!map || !selectedStop) return;
    map.panTo({ lat: selectedStop.latitude, lng: selectedStop.longitude });
  }, [map, selectedStop]);

  return null;
}

function StopMarker({
  stop,
  isSelected,
  isConfirmed,
  isInfoOpen,
  onOpenInfo,
  onCloseInfo,
  onSelectStop,
}: {
  stop: BusStopPoint;
  isSelected: boolean;
  isConfirmed: boolean;
  isInfoOpen: boolean;
  onOpenInfo: () => void;
  onCloseInfo: () => void;
  onSelectStop?: (stop: BusStopPoint) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const handleClick = useCallback(() => {
    onSelectStop?.(stop);
    onOpenInfo();
  }, [onOpenInfo, onSelectStop, stop]);

  const pinClass = isConfirmed
    ? 'bg-emerald-600 text-white border-white ring-2 ring-emerald-600/40'
    : isSelected
      ? 'bg-indigo-700 text-white border-white ring-2 ring-indigo-700/35'
      : 'bg-white text-slate-900 border-slate-700';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: stop.latitude, lng: stop.longitude }}
        title={`${stop.stopOrder}. ${stop.name}`}
        zIndex={isConfirmed ? 30 : isSelected ? 20 : 10}
        onClick={handleClick}
      >
        <div
          className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-semibold tabular-nums shadow-md transition-transform ${pinClass} ${
            isSelected || isConfirmed ? 'scale-110' : 'hover:scale-105'
          }`}
        >
          {isConfirmed ? (
            <Check className="h-4 w-4" aria-hidden="true" />
          ) : (
            stop.stopOrder
          )}
        </div>
      </AdvancedMarker>

      {isInfoOpen && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={220}
          onCloseClick={onCloseInfo}
        >
          <div className="space-y-1 p-0.5 text-slate-900">
            <p className="text-xs font-medium text-slate-500">
              Stop {stop.stopOrder}
            </p>
            <p className="text-sm font-semibold leading-snug">{stop.name}</p>
            <p className="font-mono text-[11px] tabular-nums text-slate-500">
              {stop.latitude.toFixed(5)}, {stop.longitude.toFixed(5)}
            </p>
            {isConfirmed && (
              <p className="pt-1 text-xs font-medium text-emerald-700">
                Marked as coming
              </p>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function BusMarker({
  location,
  routeCode,
}: {
  location: BusLocation;
  routeCode?: string;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [open, setOpen] = useState(false);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: location.latitude, lng: location.longitude }}
        title={routeCode ? `${routeCode} live location` : 'Bus live location'}
        zIndex={50}
        onClick={() => setOpen(true)}
      >
        <div className="flex items-center gap-1.5 rounded-lg border-2 border-white bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white shadow-lg">
          <Bus className="h-4 w-4 shrink-0" aria-hidden="true" />
          {routeCode && <span className="font-mono tabular-nums">{routeCode}</span>}
        </div>
      </AdvancedMarker>

      {open && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={220}
          onCloseClick={() => setOpen(false)}
        >
          <div className="space-y-1 p-0.5 text-slate-900">
            <p className="text-sm font-semibold">
              {routeCode ?? location.routeId} Live Position
            </p>
            <p className="font-mono text-[11px] tabular-nums text-slate-500">
              {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
            </p>
            <p className="text-xs text-slate-600">
              Updated {new Date(location.updatedAt).toLocaleTimeString()}
            </p>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function MapViewport({
  stops,
  selectedStopOrder,
  confirmedStopOrder,
  location,
  routeCode,
  followLocation,
  onSelectStop,
}: BusMapProps) {
  const status = useApiLoadingStatus();
  const [openInfoStopOrder, setOpenInfoStopOrder] = useState<number | null>(null);

  const safeStops = stops ?? [];

  const selectedStop = useMemo(
    () => safeStops.find((s) => s.stopOrder === selectedStopOrder) ?? null,
    [safeStops, selectedStopOrder]
  );

  useEffect(() => {
    setOpenInfoStopOrder(selectedStopOrder ?? null);
  }, [selectedStopOrder, routeCode]);

  if (status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="flex h-[440px] w-full flex-col items-center justify-center gap-2 bg-slate-100 px-6 text-center lg:h-[540px]">
        <AlertCircle className="h-6 w-6 text-rose-600" aria-hidden="true" />
        <p className="text-sm font-semibold text-slate-900">
          Unable to load Google Maps
        </p>
        <p className="max-w-sm text-xs text-slate-600">
          Check your network connection and Google Maps API key configuration.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-[440px] w-full lg:h-[540px]">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        defaultCenter={
          safeStops[0]
            ? { lat: safeStops[0].latitude, lng: safeStops[0].longitude }
            : DEFAULT_CENTER
        }
        defaultZoom={14}
        gestureHandling="greedy"
        mapTypeControl={false}
        streetViewControl={false}
        fullscreenControl={true}
        className="h-full w-full"
      >
        <RoutePolyline stops={safeStops} />
        <MapBoundsController
          stops={safeStops}
          location={location}
          selectedStop={selectedStop}
          followLocation={followLocation}
        />

        {safeStops.map((stop) => (
          <StopMarker
            key={`${stop.routeCode}-${stop.stopOrder}`}
            stop={stop}
            isSelected={selectedStopOrder === stop.stopOrder}
            isConfirmed={confirmedStopOrder === stop.stopOrder}
            isInfoOpen={openInfoStopOrder === stop.stopOrder}
            onOpenInfo={() => setOpenInfoStopOrder(stop.stopOrder)}
            onCloseInfo={() => setOpenInfoStopOrder(null)}
            onSelectStop={onSelectStop}
          />
        ))}

        {location && <BusMarker location={location} routeCode={routeCode} />}
      </GoogleMap>
    </div>
  );
}

export function BusMap(props: BusMapProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '';

  if (!apiKey) {
    return (
      <div className="flex h-[440px] w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-6 text-center lg:h-[540px]">
        <MapPin className="h-6 w-6 text-slate-400" aria-hidden="true" />
        <p className="text-sm font-semibold text-slate-900">
          Google Maps API key required
        </p>
        <p className="max-w-sm text-xs text-slate-600">
          Configure <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span>{' '}
          to display the interactive campus bus map.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
      <APIProvider
        apiKey={apiKey}
        libraries={['marker']}
        language="en"
      >
        <MapViewport {...props} />
      </APIProvider>
    </div>
  );
}
