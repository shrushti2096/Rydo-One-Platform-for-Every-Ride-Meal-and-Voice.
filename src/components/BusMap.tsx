import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { BusLocation } from '../types';

export interface BusStopPoint {
  routeCode: string;
  stopOrder: number;
  name: string;
  latitude: number;
  longitude: number;
}

export interface MapPickMarker {
  lat: number;
  lng: number;
  label?: string;
}

export interface MapEndpointPin {
  lat: number;
  lng: number;
  confirmed: boolean;
  label: string;
}

export interface BusEndpoints {
  college?: MapEndpointPin | null;
  hostel?: MapEndpointPin | null;
}

interface BusMapProps {
  stops?: BusStopPoint[];
  selectedStopOrder?: number | null;
  confirmedStopOrder?: number | null;
  location?: BusLocation | null;
  routeCode?: string;
  followLocation?: boolean;
  routeLine?: Array<[number, number]>;
  endpoints?: BusEndpoints;
  busDelayed?: boolean;
  onSelectStop?: (stop: BusStopPoint) => void;
  onMapClick?: (lat: number, lng: number) => void;
  pickMarker?: MapPickMarker | null;
  heightClassName?: string;
}

// Neutral PCMC / Pune viewport used ONLY when zero stops, endpoints, or bus
// coordinates exist yet. No markers or pins are placed here.
const DEFAULT_CENTER: [number, number] = [18.65, 73.76];

function createPopupElement(lines: Array<{ text: string; className: string }>): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'space-y-0.5 text-slate-900 min-w-[140px]';
  for (const line of lines) {
    const p = document.createElement('p');
    p.className = line.className;
    p.textContent = line.text;
    wrapper.appendChild(p);
  }
  return wrapper;
}

function buildEndpointIcon(kind: 'college' | 'hostel', confirmed: boolean): L.DivIcon {
  const el = document.createElement('div');
  const bg =
    kind === 'college'
      ? confirmed
        ? 'bg-gradient-to-br from-blue-600 to-iris-600'
        : 'bg-blue-400'
      : confirmed
        ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
        : 'bg-emerald-400';
  el.className = `flex h-9 w-9 items-center justify-center rounded-xl border-2 border-white text-xs font-bold text-white shadow-lg ${bg}`;
  el.textContent = kind === 'college' ? 'C' : 'H';
  return L.divIcon({
    html: el,
    className: 'bus-map-endpoint-icon',
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -20],
  });
}

function buildStopIcon(stopOrder: number, isSelected: boolean, isConfirmed: boolean): L.DivIcon {
  const el = document.createElement('div');
  const base =
    'flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-semibold tabular-nums shadow-md transition-transform';
  const variant = isConfirmed
    ? 'bg-emerald-600 text-white border-white ring-2 ring-emerald-500/40 scale-110'
    : isSelected
      ? 'bg-iris-600 text-white border-white ring-2 ring-iris-500/35 scale-110'
      : 'bg-white text-indigo-900 border-indigo-600';

  el.className = `${base} ${variant}`;
  if (isConfirmed) {
    el.setAttribute('aria-label', `Confirmed stop ${stopOrder}`);
    el.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
  } else {
    el.textContent = String(stopOrder);
  }

  return L.divIcon({
    html: el,
    className: 'bus-map-stop-icon',
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -18],
  });
}

function buildBusIcon(routeCode?: string, delayed = false): L.DivIcon {
  const el = document.createElement('div');
  const bg = delayed
    ? 'bg-gradient-to-r from-amber-500 to-coral-600 ring-2 ring-amber-400/50'
    : 'bg-gradient-to-r from-[#0b7e94] via-[#3b68d6] to-[#7c52d6] ring-2 ring-blue-300/60';
  el.className =
    `inline-flex items-center gap-1.5 rounded-xl border-2 border-white ${bg} px-2.5 py-1.5 text-xs font-semibold text-white shadow-lg whitespace-nowrap`;

  const svgWrap = document.createElement('span');
  svgWrap.className = 'inline-flex shrink-0';
  svgWrap.innerHTML =
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/></svg>';
  el.appendChild(svgWrap);

  if (routeCode) {
    const label = document.createElement('span');
    label.className = 'font-mono tabular-nums';
    label.textContent = delayed ? `${routeCode} !` : routeCode;
    el.appendChild(label);
  }

  return L.divIcon({
    html: el,
    className: 'bus-map-vehicle-icon',
    iconSize: [routeCode ? 96 : 40, 32],
    iconAnchor: [routeCode ? 48 : 20, 16],
    popupAnchor: [0, -18],
  });
}

function buildPickIcon(): L.DivIcon {
  const el = document.createElement('div');
  el.className =
    'flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-gradient-to-br from-amber-500 to-coral-600 text-white shadow-lg ring-2 ring-amber-500/40';
  el.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';

  return L.divIcon({
    html: el,
    className: 'bus-map-pick-icon',
    iconSize: [32, 32],
    iconAnchor: [16, 28],
    popupAnchor: [0, -28],
  });
}

export function BusMap({
  stops,
  selectedStopOrder,
  confirmedStopOrder,
  location,
  routeCode,
  followLocation,
  routeLine,
  endpoints,
  busDelayed = false,
  onSelectStop,
  onMapClick,
  pickMarker,
  heightClassName = 'h-[440px] lg:h-[540px]',
}: BusMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const stopsLayerRef = useRef<L.LayerGroup | null>(null);
  const endpointsLayerRef = useRef<L.LayerGroup | null>(null);
  const polylineRef = useRef<L.Polyline | null>(null);
  const busMarkerRef = useRef<L.Marker | null>(null);
  const pickMarkerRef = useRef<L.Marker | null>(null);
  const lastFittedKeyRef = useRef<string>('');
  const centeredFirstLocationRef = useRef<boolean>(false);

  const onSelectStopRef = useRef(onSelectStop);
  const onMapClickRef = useRef(onMapClick);
  onSelectStopRef.current = onSelectStop;
  onMapClickRef.current = onMapClick;

  const safeStops = useMemo(() => stops ?? [], [stops]);
  const safeRouteLine = useMemo(() => routeLine ?? [], [routeLine]);

  const stopsBoundsKey = useMemo(() => {
    const stopKey = safeStops
      .map(
        (s) =>
          `${s.routeCode}:${s.stopOrder}:${s.latitude.toFixed(4)},${s.longitude.toFixed(4)}`
      )
      .join('|');
    const cKey = endpoints?.college
      ? `C:${endpoints.college.lat.toFixed(4)},${endpoints.college.lng.toFixed(4)}`
      : '';
    const hKey = endpoints?.hostel
      ? `H:${endpoints.hostel.lat.toFixed(4)},${endpoints.hostel.lng.toFixed(4)}`
      : '';
    return [stopKey, cKey, hKey].filter(Boolean).join('||');
  }, [safeStops, endpoints?.college, endpoints?.hostel]);

  // Initialize Leaflet map once.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = safeStops[0]
      ? [safeStops[0].latitude, safeStops[0].longitude]
      : endpoints?.college
        ? [endpoints.college.lat, endpoints.college.lng]
        : endpoints?.hostel
          ? [endpoints.hostel.lat, endpoints.hostel.lng]
          : DEFAULT_CENTER;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: 13,
      zoomControl: true,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    stopsLayerRef.current = L.layerGroup().addTo(map);
    endpointsLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (event: L.LeafletMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current(event.latlng.lat, event.latlng.lng);
      }
    });

    mapRef.current = map;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      stopsLayerRef.current = null;
      endpointsLayerRef.current = null;
      polylineRef.current = null;
      busMarkerRef.current = null;
      pickMarkerRef.current = null;
      lastFittedKeyRef.current = '';
      centeredFirstLocationRef.current = false;
    };
  }, []);

  // Update cursor hint when map click picker mode is active.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const container = map.getContainer();
    container.style.cursor = onMapClick ? 'crosshair' : '';
  }, [onMapClick]);

  // Render confirmed/set College & Hostel endpoint markers.
  useEffect(() => {
    const layer = endpointsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const entries: Array<{ kind: 'college' | 'hostel'; pin: MapEndpointPin }> = [];
    if (endpoints?.college) {
      entries.push({ kind: 'college', pin: endpoints.college });
    }
    if (endpoints?.hostel) {
      entries.push({ kind: 'hostel', pin: endpoints.hostel });
    }

    for (const { kind, pin } of entries) {
      const marker = L.marker([pin.lat, pin.lng], {
        icon: buildEndpointIcon(kind, pin.confirmed),
        zIndexOffset: 350,
        title: pin.label,
      });
      marker.bindPopup(
        createPopupElement([
          {
            text: `${kind === 'college' ? 'College' : 'Hostel'}${pin.confirmed ? ' (Confirmed)' : ' (Unconfirmed)'}`,
            className: 'text-[11px] font-semibold text-slate-500 m-0',
          },
          { text: pin.label, className: 'text-sm font-semibold leading-snug m-0' },
          {
            text: `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`,
            className: 'font-mono text-[11px] text-slate-500 m-0',
          },
        ])
      );
      marker.addTo(layer);
    }
  }, [endpoints?.college, endpoints?.hostel]);

  // Render route polyline (ORS road line if available, else stop/endpoint line) and stop markers.
  useEffect(() => {
    const map = mapRef.current;
    const layer = stopsLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (polylineRef.current) {
      polylineRef.current.remove();
      polylineRef.current = null;
    }

    if (safeRouteLine.length >= 2) {
      polylineRef.current = L.polyline(safeRouteLine, {
        color: '#3b68d6',
        weight: 5,
        opacity: 0.9,
      }).addTo(map);
    } else if (safeStops.length >= 2) {
      const latLngs: [number, number][] = safeStops.map((s) => [
        s.latitude,
        s.longitude,
      ]);
      polylineRef.current = L.polyline(latLngs, {
        color: '#7c52d6',
        weight: 4,
        opacity: 0.8,
        dashArray: '6 6',
      }).addTo(map);
    } else if (endpoints?.college && endpoints?.hostel) {
      polylineRef.current = L.polyline(
        [
          [endpoints.hostel.lat, endpoints.hostel.lng],
          [endpoints.college.lat, endpoints.college.lng],
        ],
        {
          color: '#0b7e94',
          weight: 3,
          opacity: 0.65,
          dashArray: '6 8',
        }
      ).addTo(map);
    }

    for (const stop of safeStops) {
      const isSelected = selectedStopOrder === stop.stopOrder;
      const isConfirmed = confirmedStopOrder === stop.stopOrder;

      const marker = L.marker([stop.latitude, stop.longitude], {
        icon: buildStopIcon(stop.stopOrder, isSelected, isConfirmed),
        zIndexOffset: isConfirmed ? 300 : isSelected ? 200 : 100,
        title: `${stop.stopOrder}. ${stop.name}`,
      });

      const popupLines = [
        { text: `Stop ${stop.stopOrder}`, className: 'text-[11px] font-medium text-slate-500 m-0' },
        { text: stop.name, className: 'text-sm font-semibold leading-snug m-0' },
        {
          text: `${stop.latitude.toFixed(5)}, ${stop.longitude.toFixed(5)}`,
          className: 'font-mono text-[11px] text-slate-500 m-0',
        },
      ];
      if (isConfirmed) {
        popupLines.push({
          text: 'Marked as coming',
          className: 'text-xs font-medium text-emerald-700 pt-0.5 m-0',
        });
      }
      marker.bindPopup(createPopupElement(popupLines));

      marker.on('click', () => {
        onSelectStopRef.current?.(stop);
      });

      marker.addTo(layer);

      if (isSelected) {
        marker.openPopup();
      }
    }
  }, [
    safeStops,
    safeRouteLine,
    endpoints?.college,
    endpoints?.hostel,
    selectedStopOrder,
    confirmedStopOrder,
  ]);

  // Fit bounds when stops or endpoints change.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !stopsBoundsKey) return;
    if (lastFittedKeyRef.current === stopsBoundsKey) return;
    lastFittedKeyRef.current = stopsBoundsKey;

    const points: [number, number][] = safeStops.map((s) => [
      s.latitude,
      s.longitude,
    ]);
    if (endpoints?.college) {
      points.push([endpoints.college.lat, endpoints.college.lng]);
    }
    if (endpoints?.hostel) {
      points.push([endpoints.hostel.lat, endpoints.hostel.lng]);
    }
    if (location) {
      points.push([location.latitude, location.longitude]);
      centeredFirstLocationRef.current = true;
    }

    if (points.length === 1) {
      map.setView(points[0], 16, { animate: true });
    } else if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 16 });
    }
  }, [safeStops, endpoints?.college, endpoints?.hostel, stopsBoundsKey, location]);

  // Pan smoothly to selected stop.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || selectedStopOrder == null) return;
    const stop = safeStops.find((s) => s.stopOrder === selectedStopOrder);
    if (!stop) return;
    map.panTo([stop.latitude, stop.longitude], { animate: true });
  }, [selectedStopOrder, safeStops]);

  // Render live bus marker & optional follow pan.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!location) {
      if (busMarkerRef.current) {
        busMarkerRef.current.remove();
        busMarkerRef.current = null;
      }
      return;
    }

    const pos: [number, number] = [location.latitude, location.longitude];
    const popupContent = createPopupElement([
      {
        text: `${routeCode ?? location.routeId}${busDelayed ? ' · Location delayed' : ' Live Position'}`,
        className: 'text-sm font-semibold m-0',
      },
      {
        text: `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`,
        className: 'font-mono text-[11px] text-slate-500 m-0',
      },
      {
        text: `Updated ${new Date(location.updatedAt).toLocaleTimeString()}`,
        className: 'text-xs text-slate-600 m-0',
      },
    ]);

    if (!busMarkerRef.current) {
      busMarkerRef.current = L.marker(pos, {
        icon: buildBusIcon(routeCode, busDelayed),
        zIndexOffset: 500,
        title: routeCode
          ? `${routeCode}${busDelayed ? ' (delayed)' : ' live location'}`
          : 'Bus live location',
      })
        .bindPopup(popupContent)
        .addTo(map);
    } else {
      busMarkerRef.current.setLatLng(pos);
      busMarkerRef.current.setIcon(buildBusIcon(routeCode, busDelayed));
      busMarkerRef.current.setPopupContent(popupContent);
    }

    if (
      safeStops.length === 0 &&
      !endpoints?.college &&
      !endpoints?.hostel &&
      !centeredFirstLocationRef.current
    ) {
      centeredFirstLocationRef.current = true;
      map.setView(pos, 16, { animate: true });
    } else if (followLocation) {
      map.panTo(pos, { animate: true });
    }
  }, [
    location,
    routeCode,
    busDelayed,
    safeStops.length,
    endpoints?.college,
    endpoints?.hostel,
    followLocation,
  ]);

  // Render optional admin location-picker marker.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!pickMarker) {
      if (pickMarkerRef.current) {
        pickMarkerRef.current.remove();
        pickMarkerRef.current = null;
      }
      return;
    }

    const pos: [number, number] = [pickMarker.lat, pickMarker.lng];
    const popupContent = createPopupElement([
      {
        text: pickMarker.label || 'Selected location',
        className: 'text-sm font-semibold m-0',
      },
      {
        text: `${pickMarker.lat.toFixed(5)}, ${pickMarker.lng.toFixed(5)}`,
        className: 'font-mono text-[11px] text-slate-500 m-0',
      },
    ]);

    if (!pickMarkerRef.current) {
      pickMarkerRef.current = L.marker(pos, {
        icon: buildPickIcon(),
        zIndexOffset: 600,
      })
        .bindPopup(popupContent)
        .addTo(map);
    } else {
      pickMarkerRef.current.setLatLng(pos);
      pickMarkerRef.current.setPopupContent(popupContent);
    }

    map.panTo(pos, { animate: true });
  }, [pickMarker]);

  return (
    <div className="overflow-hidden rounded-2xl border border-blue-200/80 bg-indigo-50/40 shadow-sm">
      <div
        ref={containerRef}
        className={`relative z-0 w-full ${heightClassName}`}
        aria-label="Interactive campus bus map"
      />
    </div>
  );
}
