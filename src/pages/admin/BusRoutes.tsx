import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bus,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  BusMap,
  type BusEndpoints,
  type BusStopPoint,
  type MapPickMarker,
} from '../../components/BusMap';
import {
  DEFAULT_COLLEGE_ADDRESS,
  DEFAULT_HOSTEL_ADDRESS,
  isValidLatLng,
} from '../../lib/busEta';
import { useAuth } from '../../hooks/useAuth';
import { isMissingColumnError, isMissingTableError } from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface AdminBusRoutesProps {
  onBackToDashboard?: () => void;
  onManageUsers?: () => void;
}

interface BusRouteRecord {
  code: string;
  name: string;
  capacity: number;
  active: boolean;
  busNumber: string;
  driverId: string;
  driverName: string;
  createdAt?: string;
  collegeName: string;
  collegeLat: number | null;
  collegeLng: number | null;
  collegeConfirmed: boolean;
  hostelName: string;
  hostelLat: number | null;
  hostelLng: number | null;
  hostelConfirmed: boolean;
}

interface BusStopRecord {
  routeCode: string;
  stopOrder: number;
  name: string;
  latitude: number;
  longitude: number;
}

interface DriverOption {
  id: string;
  fullName: string;
  phone: string | null;
}

interface RawRouteRow {
  code?: string | null;
  name?: string | null;
  capacity?: number | null;
  active?: boolean | null;
  bus_number?: string | null;
  driver_id?: string | null;
  driver_name?: string | null;
  created_at?: string | null;
  college_name?: string | null;
  college_lat?: number | null;
  college_lng?: number | null;
  college_confirmed?: boolean | null;
  hostel_name?: string | null;
  hostel_lat?: number | null;
  hostel_lng?: number | null;
  hostel_confirmed?: boolean | null;
}

interface RawStopRow {
  route_code?: string | null;
  stop_order?: number | null;
  name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

interface RawDriverRow {
  id?: string | null;
  full_name?: string | null;
  role?: string | null;
  phone?: string | null;
}

const ADMIN_BUS_SQL_NOTE = `-- Run /supabase/migrations/010_bus_trips_and_strict_rls.sql
-- in the Supabase SQL Editor to enable buses, routes, stops, driver assignments, trips, and strict RLS.`;

export default function AdminBusRoutes({
  onBackToDashboard,
  onManageUsers,
}: AdminBusRoutesProps) {
  const [routes, setRoutes] = useState<BusRouteRecord[]>([]);
  const [stops, setStops] = useState<BusStopRecord[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tableMissing, setTableMissing] = useState(false);
  const [missingDriverCols, setMissingDriverCols] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // Add Route Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newBusNumber, setNewBusNumber] = useState('');
  const [newCapacity, setNewCapacity] = useState('40');
  const [newDriverId, setNewDriverId] = useState('');
  const [creatingRoute, setCreatingRoute] = useState(false);
  const [addFormError, setAddFormError] = useState<string | null>(null);

  // Edit Selected Route state
  const [editName, setEditName] = useState('');
  const [editBusNumber, setEditBusNumber] = useState('');
  const [editCapacity, setEditCapacity] = useState('40');
  const [editActive, setEditActive] = useState(true);
  const [editDriverId, setEditDriverId] = useState('');
  const [savingRoute, setSavingRoute] = useState(false);
  const [confirmDeleteRoute, setConfirmDeleteRoute] = useState(false);
  const [deletingRoute, setDeletingRoute] = useState(false);

  // Add Stop state
  const [stopName, setStopName] = useState('');
  const [stopLat, setStopLat] = useState('');
  const [stopLng, setStopLng] = useState('');
  const [savingStop, setSavingStop] = useState(false);

  const { user } = useAuth();

  // Edit Stop state
  const [editingStopOrder, setEditingStopOrder] = useState<number | null>(null);
  const [editStopName, setEditStopName] = useState('');
  const [editStopLat, setEditStopLat] = useState('');
  const [editStopLng, setEditStopLng] = useState('');
  const [stopBusyOrder, setStopBusyOrder] = useState<number | null>(null);

  // College & Hostel endpoint picker state (never guessed; Admin sets & confirms)
  const [missingEndpointCols, setMissingEndpointCols] = useState(false);
  const [mapPickTarget, setMapPickTarget] = useState<'stop' | 'college' | 'hostel'>('stop');
  const [collegeLatInput, setCollegeLatInput] = useState('');
  const [collegeLngInput, setCollegeLngInput] = useState('');
  const [hostelLatInput, setHostelLatInput] = useState('');
  const [hostelLngInput, setHostelLngInput] = useState('');
  const [savingEndpoint, setSavingEndpoint] = useState<'college' | 'hostel' | null>(null);

  const loadData = useCallback(async (isManualRefresh = false) => {
    if (!isSupabaseConfigured) {
      setError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      setLoading(false);
      setRefreshing(false);
      return;
    }

    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      let routeRows: RawRouteRow[] = [];
      let lacksDriverCols = false;
      let lacksEndpointCols = false;

      const fullWithEndpointsRes = await supabase
        .from('bus_routes')
        .select(
          'code, name, capacity, active, bus_number, driver_id, driver_name, created_at, college_name, college_lat, college_lng, college_confirmed, hostel_name, hostel_lat, hostel_lng, hostel_confirmed'
        )
        .order('code', { ascending: true });

      if (!fullWithEndpointsRes.error) {
        routeRows = (fullWithEndpointsRes.data ?? []) as RawRouteRow[];
      } else if (isMissingTableError(fullWithEndpointsRes.error)) {
        setTableMissing(true);
        setMissingDriverCols(false);
        setMissingEndpointCols(false);
        setRoutes([]);
        setStops([]);
        setLastUpdated(new Date());
        return;
      } else if (isMissingColumnError(fullWithEndpointsRes.error)) {
        lacksEndpointCols = true;
        const fullRoutesRes = await supabase
          .from('bus_routes')
          .select('code, name, capacity, active, bus_number, driver_id, driver_name, created_at')
          .order('code', { ascending: true });

        if (!fullRoutesRes.error) {
          routeRows = (fullRoutesRes.data ?? []) as RawRouteRow[];
        } else if (isMissingColumnError(fullRoutesRes.error)) {
          lacksDriverCols = true;
          const basicRoutesRes = await supabase
            .from('bus_routes')
            .select('code, name, capacity, active, created_at')
            .order('code', { ascending: true });

          if (basicRoutesRes.error) {
            throw new Error(basicRoutesRes.error.message || 'Could not load bus routes.');
          }
          routeRows = (basicRoutesRes.data ?? []) as RawRouteRow[];
        } else {
          throw new Error(fullRoutesRes.error.message || 'Could not load bus routes.');
        }
      } else {
        throw new Error(fullWithEndpointsRes.error.message || 'Could not load bus routes.');
      }

      const [stopsRes, profilesRes] = await Promise.all([
        supabase
          .from('bus_stops')
          .select('route_code, stop_order, name, latitude, longitude')
          .order('route_code', { ascending: true })
          .order('stop_order', { ascending: true }),
        supabase
          .from('profiles')
          .select('id, full_name, role, phone')
          .order('full_name', { ascending: true }),
      ]);

      setTableMissing(false);
      setMissingDriverCols(lacksDriverCols);
      setMissingEndpointCols(lacksEndpointCols);

      const mappedRoutes: BusRouteRecord[] = routeRows
        .filter((r) => Boolean(r.code?.trim()))
        .map((r) => ({
          code: r.code!.trim(),
          name: r.name?.trim() || r.code!.trim(),
          capacity: Math.max(1, Number(r.capacity) || 40),
          active: r.active !== false,
          busNumber: r.bus_number?.trim() || '',
          driverId: r.driver_id?.trim() || '',
          driverName: r.driver_name?.trim() || '',
          createdAt: r.created_at ?? undefined,
          collegeName: r.college_name?.trim() || DEFAULT_COLLEGE_ADDRESS,
          collegeLat: typeof r.college_lat === 'number' ? r.college_lat : null,
          collegeLng: typeof r.college_lng === 'number' ? r.college_lng : null,
          collegeConfirmed: Boolean(r.college_confirmed),
          hostelName: r.hostel_name?.trim() || DEFAULT_HOSTEL_ADDRESS,
          hostelLat: typeof r.hostel_lat === 'number' ? r.hostel_lat : null,
          hostelLng: typeof r.hostel_lng === 'number' ? r.hostel_lng : null,
          hostelConfirmed: Boolean(r.hostel_confirmed),
        }));

      const mappedStops: BusStopRecord[] = !stopsRes.error && Array.isArray(stopsRes.data)
        ? (stopsRes.data as RawStopRow[])
            .filter((s) => Boolean(s.route_code && s.name))
            .map((s) => ({
              routeCode: s.route_code!.trim(),
              stopOrder: Number(s.stop_order) || 1,
              name: s.name!.trim(),
              latitude: Number(s.latitude) || 0,
              longitude: Number(s.longitude) || 0,
            }))
        : [];

      const mappedDrivers: DriverOption[] = !profilesRes.error && Array.isArray(profilesRes.data)
        ? (profilesRes.data as RawDriverRow[])
            .filter((p) => p.id && (p.role ?? '').trim().toLowerCase() === 'driver')
            .map((p) => ({
              id: p.id!,
              fullName: p.full_name?.trim() || 'Unnamed Driver',
              phone: p.phone?.trim() || null,
            }))
        : [];

      setRoutes(mappedRoutes);
      setStops(mappedStops);
      setDrivers(mappedDrivers);
      setSelectedCode((prev) => {
        if (prev && mappedRoutes.some((r) => r.code === prev)) return prev;
        return mappedRoutes[0]?.code ?? '';
      });
      setLastUpdated(new Date());
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not load bus routes from Supabase.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!isSupabaseConfigured || tableMissing) return;

    const channel = supabase
      .channel('admin-bus-routes-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bus_routes' },
        () => void loadData(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bus_stops' },
        () => void loadData(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => void loadData(true)
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadData, tableMissing]);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.code === selectedCode) ?? null,
    [routes, selectedCode]
  );

  const selectedStops = useMemo(
    () =>
      stops
        .filter((s) => s.routeCode === selectedCode)
        .sort((a, b) => a.stopOrder - b.stopOrder),
    [stops, selectedCode]
  );

  const stopCountsByRoute = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of stops) {
      map[s.routeCode] = (map[s.routeCode] ?? 0) + 1;
    }
    return map;
  }, [stops]);

  const driverNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const d of drivers) {
      map[d.id] = d.fullName;
    }
    return map;
  }, [drivers]);

  useEffect(() => {
    if (!selectedRoute) return;
    setEditName(selectedRoute.name);
    setEditBusNumber(selectedRoute.busNumber);
    setEditCapacity(String(selectedRoute.capacity));
    setEditActive(selectedRoute.active);
    setEditDriverId(selectedRoute.driverId);
    setCollegeLatInput(
      selectedRoute.collegeLat !== null ? String(selectedRoute.collegeLat) : ''
    );
    setCollegeLngInput(
      selectedRoute.collegeLng !== null ? String(selectedRoute.collegeLng) : ''
    );
    setHostelLatInput(
      selectedRoute.hostelLat !== null ? String(selectedRoute.hostelLat) : ''
    );
    setHostelLngInput(
      selectedRoute.hostelLng !== null ? String(selectedRoute.hostelLng) : ''
    );
    setConfirmDeleteRoute(false);
    setEditingStopOrder(null);
    setMapPickTarget('stop');
  }, [selectedRoute]);

  const stats = useMemo(() => {
    const total = routes.length;
    const active = routes.filter((r) => r.active).length;
    const assigned = routes.filter((r) => Boolean(r.driverId || r.driverName)).length;
    return { total, active, assigned, totalStops: stops.length };
  }, [routes, stops]);

  const mapStops = useMemo<BusStopPoint[]>(
    () =>
      selectedStops.map((s) => ({
        routeCode: s.routeCode,
        stopOrder: s.stopOrder,
        name: s.name,
        latitude: s.latitude,
        longitude: s.longitude,
      })),
    [selectedStops]
  );

  const mapEndpoints = useMemo<BusEndpoints>(() => {
    if (!selectedRoute) return {};
    const college =
      typeof selectedRoute.collegeLat === 'number' &&
      typeof selectedRoute.collegeLng === 'number' &&
      isValidLatLng(selectedRoute.collegeLat, selectedRoute.collegeLng)
        ? {
            lat: selectedRoute.collegeLat,
            lng: selectedRoute.collegeLng,
            confirmed: selectedRoute.collegeConfirmed,
            label: selectedRoute.collegeName,
          }
        : null;
    const hostel =
      typeof selectedRoute.hostelLat === 'number' &&
      typeof selectedRoute.hostelLng === 'number' &&
      isValidLatLng(selectedRoute.hostelLat, selectedRoute.hostelLng)
        ? {
            lat: selectedRoute.hostelLat,
            lng: selectedRoute.hostelLng,
            confirmed: selectedRoute.hostelConfirmed,
            label: selectedRoute.hostelName,
          }
        : null;
    return { college, hostel };
  }, [selectedRoute]);

  const pickMarker = useMemo<MapPickMarker | null>(() => {
    if (mapPickTarget === 'college') {
      const lat = Number(collegeLatInput);
      const lng = Number(collegeLngInput);
      if (collegeLatInput.trim() !== '' && collegeLngInput.trim() !== '' && isValidLatLng(lat, lng)) {
        return { lat, lng, label: 'College pin (unsaved preview)' };
      }
      return null;
    }
    if (mapPickTarget === 'hostel') {
      const lat = Number(hostelLatInput);
      const lng = Number(hostelLngInput);
      if (hostelLatInput.trim() !== '' && hostelLngInput.trim() !== '' && isValidLatLng(lat, lng)) {
        return { lat, lng, label: 'Hostel pin (unsaved preview)' };
      }
      return null;
    }

    if (editingStopOrder !== null) {
      const lat = Number(editStopLat);
      const lng = Number(editStopLng);
      if (
        editStopLat.trim() !== '' &&
        editStopLng.trim() !== '' &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180
      ) {
        return {
          lat,
          lng,
          label: editStopName.trim() || `Editing stop #${editingStopOrder}`,
        };
      }
      return null;
    }

    const lat = Number(stopLat);
    const lng = Number(stopLng);
    if (
      stopLat.trim() !== '' &&
      stopLng.trim() !== '' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      return {
        lat,
        lng,
        label: stopName.trim() || 'New stop location',
      };
    }
    return null;
  }, [
    mapPickTarget,
    collegeLatInput,
    collegeLngInput,
    hostelLatInput,
    hostelLngInput,
    editingStopOrder,
    editStopLat,
    editStopLng,
    editStopName,
    stopLat,
    stopLng,
    stopName,
  ]);

  const handleMapPick = useCallback(
    (lat: number, lng: number) => {
      const latText = lat.toFixed(6);
      const lngText = lng.toFixed(6);
      if (mapPickTarget === 'college') {
        setCollegeLatInput(latText);
        setCollegeLngInput(lngText);
        return;
      }
      if (mapPickTarget === 'hostel') {
        setHostelLatInput(latText);
        setHostelLngInput(lngText);
        return;
      }
      if (editingStopOrder !== null) {
        setEditStopLat(latText);
        setEditStopLng(lngText);
      } else {
        setStopLat(latText);
        setStopLng(lngText);
      }
    },
    [mapPickTarget, editingStopOrder]
  );

  async function handleConfirmEndpoint(kind: 'college' | 'hostel') {
    if (!selectedRoute) return;
    setError(null);
    setNotice(null);

    const latRaw = kind === 'college' ? collegeLatInput : hostelLatInput;
    const lngRaw = kind === 'college' ? collegeLngInput : hostelLngInput;
    const lat = Number(latRaw);
    const lng = Number(lngRaw);

    if (latRaw.trim() === '' || lngRaw.trim() === '' || !isValidLatLng(lat, lng)) {
      setError(
        `Pick a valid ${kind === 'college' ? 'College' : 'Hostel'} point on the map or enter valid latitude & longitude first.`
      );
      return;
    }

    setSavingEndpoint(kind);
    try {
      const payload =
        kind === 'college'
          ? {
              college_name: selectedRoute.collegeName || DEFAULT_COLLEGE_ADDRESS,
              college_lat: lat,
              college_lng: lng,
              college_confirmed: true,
              college_confirmed_at: new Date().toISOString(),
              college_confirmed_by: user?.id ?? null,
            }
          : {
              hostel_name: selectedRoute.hostelName || DEFAULT_HOSTEL_ADDRESS,
              hostel_lat: lat,
              hostel_lng: lng,
              hostel_confirmed: true,
              hostel_confirmed_at: new Date().toISOString(),
              hostel_confirmed_by: user?.id ?? null,
            };

      const { error: updateErr } = await supabase
        .from('bus_routes')
        .update(payload)
        .eq('code', selectedRoute.code);

      if (updateErr) {
        throw new Error(updateErr.message || `Could not confirm ${kind} location.`);
      }

      setMapPickTarget('stop');
      setNotice(
        `Confirmed ${kind === 'college' ? 'College' : 'Hostel'} coordinates (${lat.toFixed(5)}, ${lng.toFixed(5)}) for ${selectedRoute.code}.`
      );
      await loadData(true);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : `Could not confirm ${kind} location.`
      );
    } finally {
      setSavingEndpoint(null);
    }
  }

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(ADMIN_BUS_SQL_NOTE);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      setCopiedSql(false);
    }
  }

  function openAddRouteModal() {
    setAddFormError(null);
    setNewCode('');
    setNewName('');
    setNewBusNumber('');
    setNewCapacity('40');
    setNewDriverId('');
    setAddModalOpen(true);
  }

  async function handleCreateRoute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAddFormError(null);
    setError(null);
    setNotice(null);

    const code = newCode.trim().toUpperCase().replace(/\s+/g, '-');
    const name = newName.trim();
    const capacity = Number(newCapacity);
    const busNumber = newBusNumber.trim();
    const driverName = newDriverId ? driverNameById[newDriverId] ?? '' : '';

    if (!code) {
      setAddFormError('Please enter a route code (for example, R1 or BUS-1).');
      return;
    }
    if (!name) {
      setAddFormError('Please enter a route name.');
      return;
    }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) {
      setAddFormError('Capacity must be a whole number between 1 and 200.');
      return;
    }
    if (routes.some((r) => r.code.toUpperCase() === code)) {
      setAddFormError(`Route code "${code}" already exists.`);
      return;
    }

    setCreatingRoute(true);
    try {
      const payload: Record<string, unknown> = {
        code,
        name,
        capacity,
        active: true,
      };
      if (!missingDriverCols) {
        payload.bus_number = busNumber || null;
        payload.driver_id = newDriverId || null;
        payload.driver_name = driverName || null;
      }

      const { error: insertErr } = await supabase.from('bus_routes').insert(payload);

      if (insertErr) {
        if (isMissingColumnError(insertErr)) {
          const retry = await supabase.from('bus_routes').insert({
            code,
            name,
            capacity,
            active: true,
          });
          if (retry.error) {
            setAddFormError(retry.error.message || 'Could not create bus route.');
            return;
          }
          setMissingDriverCols(true);
        } else {
          setAddFormError(insertErr.message || 'Could not create bus route.');
          return;
        }
      }

      setAddModalOpen(false);
      setSelectedCode(code);
      setNotice(`Added bus route "${code} — ${name}".`);
      await loadData(true);
    } catch (err: unknown) {
      setAddFormError(err instanceof Error ? err.message : 'Could not create bus route.');
    } finally {
      setCreatingRoute(false);
    }
  }

  async function handleSaveRoute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRoute) return;
    setError(null);
    setNotice(null);

    const name = editName.trim();
    const capacity = Number(editCapacity);
    const busNumber = editBusNumber.trim();
    const driverName = editDriverId ? driverNameById[editDriverId] ?? '' : '';

    if (!name) {
      setError('Route name cannot be empty.');
      return;
    }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) {
      setError('Capacity must be a whole number between 1 and 200.');
      return;
    }

    setSavingRoute(true);
    try {
      const payload: Record<string, unknown> = {
        name,
        capacity,
        active: editActive,
      };
      if (!missingDriverCols) {
        payload.bus_number = busNumber || null;
        payload.driver_id = editDriverId || null;
        payload.driver_name = driverName || null;
      }

      const { error: updateErr } = await supabase
        .from('bus_routes')
        .update(payload)
        .eq('code', selectedRoute.code);

      if (updateErr) {
        if (isMissingColumnError(updateErr)) {
          const retry = await supabase
            .from('bus_routes')
            .update({ name, capacity, active: editActive })
            .eq('code', selectedRoute.code);
          if (retry.error) {
            throw new Error(retry.error.message || 'Could not update bus route.');
          }
          setMissingDriverCols(true);
          setNotice(
            `Saved "${selectedRoute.code}". Run 008_admin_buses_and_users.sql to save bus number & driver assignments.`
          );
          await loadData(true);
          return;
        }
        throw new Error(updateErr.message || 'Could not update bus route.');
      }

      setRoutes((prev) =>
        prev.map((r) =>
          r.code === selectedRoute.code
            ? {
                ...r,
                name,
                capacity,
                active: editActive,
                busNumber: missingDriverCols ? r.busNumber : busNumber,
                driverId: missingDriverCols ? r.driverId : editDriverId,
                driverName: missingDriverCols ? r.driverName : driverName,
              }
            : r
        )
      );
      setNotice(`Saved changes for ${selectedRoute.code}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update bus route.');
    } finally {
      setSavingRoute(false);
    }
  }

  async function handleDeleteRoute() {
    if (!selectedRoute) return;
    setDeletingRoute(true);
    setError(null);
    setNotice(null);

    try {
      const { error: delErr } = await supabase
        .from('bus_routes')
        .delete()
        .eq('code', selectedRoute.code);

      if (delErr) {
        throw new Error(delErr.message || 'Could not delete bus route.');
      }

      const deletedCode = selectedRoute.code;
      setConfirmDeleteRoute(false);
      setNotice(`Deleted bus route "${deletedCode}" and its stops.`);
      await loadData(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not delete bus route.');
    } finally {
      setDeletingRoute(false);
    }
  }

  async function handleAddStop(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRoute) return;
    setError(null);
    setNotice(null);

    const name = stopName.trim();
    const lat = Number(stopLat);
    const lng = Number(stopLng);

    if (!name) {
      setError('Please enter a stop name.');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setError('Latitude must be a valid number between -90 and 90.');
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      setError('Longitude must be a valid number between -180 and 180.');
      return;
    }

    const nextOrder =
      selectedStops.length > 0
        ? Math.max(...selectedStops.map((s) => s.stopOrder)) + 1
        : 1;

    setSavingStop(true);
    try {
      const { error: insertErr } = await supabase.from('bus_stops').insert({
        route_code: selectedRoute.code,
        stop_order: nextOrder,
        name,
        latitude: lat,
        longitude: lng,
      });

      if (insertErr) {
        throw new Error(insertErr.message || 'Could not add stop.');
      }

      setStopName('');
      setStopLat('');
      setStopLng('');
      setNotice(`Added stop #${nextOrder} "${name}" to ${selectedRoute.code}.`);
      await loadData(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not add stop.');
    } finally {
      setSavingStop(false);
    }
  }

  function startEditStop(stop: BusStopRecord) {
    setEditingStopOrder(stop.stopOrder);
    setEditStopName(stop.name);
    setEditStopLat(String(stop.latitude));
    setEditStopLng(String(stop.longitude));
  }

  async function handleSaveStopEdit(stop: BusStopRecord) {
    setError(null);
    setNotice(null);

    const name = editStopName.trim();
    const lat = Number(editStopLat);
    const lng = Number(editStopLng);

    if (!name) {
      setError('Stop name cannot be empty.');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setError('Latitude must be between -90 and 90.');
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      setError('Longitude must be between -180 and 180.');
      return;
    }

    setStopBusyOrder(stop.stopOrder);
    try {
      const { error: updateErr } = await supabase
        .from('bus_stops')
        .update({ name, latitude: lat, longitude: lng })
        .eq('route_code', stop.routeCode)
        .eq('stop_order', stop.stopOrder);

      if (updateErr) {
        throw new Error(updateErr.message || 'Could not update stop.');
      }

      setEditingStopOrder(null);
      setNotice(`Updated stop #${stop.stopOrder} "${name}".`);
      await loadData(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update stop.');
    } finally {
      setStopBusyOrder(null);
    }
  }

  async function handleDeleteStop(stop: BusStopRecord) {
    setStopBusyOrder(stop.stopOrder);
    setError(null);
    setNotice(null);

    try {
      const remaining = selectedStops
        .filter((s) => s.stopOrder !== stop.stopOrder)
        .map((s, idx) => ({
          route_code: stop.routeCode,
          stop_order: idx + 1,
          name: s.name,
          latitude: s.latitude,
          longitude: s.longitude,
        }));

      const { error: delErr } = await supabase
        .from('bus_stops')
        .delete()
        .eq('route_code', stop.routeCode);

      if (delErr) {
        throw new Error(delErr.message || 'Could not remove stop.');
      }

      if (remaining.length > 0) {
        const { error: reinsertErr } = await supabase
          .from('bus_stops')
          .insert(remaining);
        if (reinsertErr) {
          throw new Error(reinsertErr.message || 'Could not renumber remaining stops.');
        }
      }

      setNotice(`Removed stop "${stop.name}" from ${stop.routeCode}.`);
      await loadData(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not remove stop.');
    } finally {
      setStopBusyOrder(null);
    }
  }

  async function handleMoveStop(index: number, direction: -1 | 1) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= selectedStops.length || !selectedRoute) return;

    const current = selectedStops[index];
    setStopBusyOrder(current.stopOrder);
    setError(null);
    setNotice(null);

    try {
      const reordered = [...selectedStops];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(targetIdx, 0, moved);

      const { error: delErr } = await supabase
        .from('bus_stops')
        .delete()
        .eq('route_code', selectedRoute.code);
      if (delErr) {
        throw new Error(delErr.message || 'Could not reorder stops.');
      }

      const payload = reordered.map((s, idx) => ({
        route_code: selectedRoute.code,
        stop_order: idx + 1,
        name: s.name,
        latitude: s.latitude,
        longitude: s.longitude,
      }));

      const { error: insertErr } = await supabase.from('bus_stops').insert(payload);
      if (insertErr) {
        throw new Error(insertErr.message || 'Could not save new stop order.');
      }

      setNotice(`Updated stop order for ${selectedRoute.code}.`);
      await loadData(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not reorder stops.');
    } finally {
      setStopBusyOrder(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-4 border-b border-slate-200 pb-6">
        {onBackToDashboard && (
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Admin Dashboard</span>
          </button>
        )}

        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              Admin
              {lastUpdated && (
                <>
                  <span className="mx-1.5 text-slate-400" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-normal normal-case tracking-normal text-slate-500 tabular-nums">
                    Updated {lastUpdated.toLocaleTimeString()}
                  </span>
                </>
              )}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
              Buses, Routes &amp; Stops
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Configure campus buses, manage ordered route stops, and assign
              drivers in real time.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={loading || refreshing}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={openAddRouteModal}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Bus / Route</span>
            </button>
          </div>
        </header>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <span className="flex items-start gap-2">
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
              aria-hidden="true"
            />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="cursor-pointer text-emerald-700 hover:text-emerald-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {(tableMissing || missingDriverCols) && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">
              {tableMissing
                ? 'Bus route tables not found in Supabase yet'
                : 'Driver assignment columns are missing on bus_routes'}
            </p>
            <p className="mt-0.5 text-xs text-amber-900">
              Run <span className="font-mono">008_admin_buses_and_users.sql</span>{' '}
              in your Supabase SQL Editor to enable bus numbers and driver assignments.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopySql()}
            className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
          >
            {copiedSql ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                <span>SQL note copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy SQL note</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Buses / Routes</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? '—' : stats.total}
          </p>
          <p className="mt-1 text-xs text-slate-500">Configured routes</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Active Routes</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? '—' : stats.active}
          </p>
          <p className="mt-1 text-xs text-slate-500">Visible to students</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Drivers Assigned</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? '—' : stats.assigned}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {drivers.length} driver{drivers.length === 1 ? '' : 's'} available
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Stops</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {loading ? '—' : stats.totalStops}
          </p>
          <p className="mt-1 text-xs text-slate-500">Across all routes</p>
        </div>
      </section>

      {loading ? (
        <div className="grid gap-6 lg:grid-cols-12" aria-busy="true">
          <div className="h-72 animate-pulse rounded-xl border border-slate-200 bg-white lg:col-span-4" />
          <div className="h-96 animate-pulse rounded-xl border border-slate-200 bg-white lg:col-span-8" />
        </div>
      ) : routes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <Bus className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No buses or routes configured yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Add your first campus bus route to assign a driver and define pickup
            stops for live tracking.
          </p>
          <button
            type="button"
            onClick={openAddRouteModal}
            className="mt-5 inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add first bus route</span>
          </button>
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Left: Route List */}
          <aside className="rounded-xl border border-slate-200 bg-white p-4 lg:col-span-4">
            <h2 className="px-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Routes ({routes.length})
            </h2>
            <ul className="mt-3 space-y-1.5">
              {routes.map((route) => {
                const selected = route.code === selectedCode;
                const stopCount = stopCountsByRoute[route.code] ?? 0;
                const assignedName =
                  driverNameById[route.driverId] || route.driverName || 'Unassigned';

                return (
                  <li key={route.code}>
                    <button
                      type="button"
                      onClick={() => setSelectedCode(route.code)}
                      className={`w-full cursor-pointer rounded-lg border px-3.5 py-3 text-left transition-colors ${
                        selected
                          ? 'border-indigo-300 bg-indigo-50/70'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-indigo-700">
                          {route.code}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                            route.active
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {route.active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                        {route.name}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <UserCheck className="h-3 w-3" aria-hidden="true" />
                          <span className="truncate">{assignedName}</span>
                        </span>
                        <span className="tabular-nums">
                          {stopCount} {stopCount === 1 ? 'stop' : 'stops'}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          {/* Right: Selected Route Editor + Stops */}
          {selectedRoute && (
            <div className="space-y-6 lg:col-span-8">
              <section className="rounded-xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <p className="font-mono text-xs font-semibold text-indigo-700">
                      {selectedRoute.code}
                    </p>
                    <h2 className="mt-0.5 text-lg font-semibold text-slate-900">
                      Bus &amp; Driver Assignment
                    </h2>
                  </div>

                  {!confirmDeleteRoute ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteRoute(true)}
                      className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete route</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5">
                      <span className="text-xs font-medium text-rose-900">
                        Delete route &amp; stops?
                      </span>
                      <button
                        type="button"
                        disabled={deletingRoute}
                        onClick={() => void handleDeleteRoute()}
                        className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                      >
                        {deletingRoute && (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        )}
                        <span>Confirm</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingRoute}
                        onClick={() => setConfirmDeleteRoute(false)}
                        className="inline-flex min-h-[30px] cursor-pointer items-center rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                <form onSubmit={handleSaveRoute} className="mt-5 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <label
                        htmlFor="edit-route-name"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Route name
                      </label>
                      <input
                        id="edit-route-name"
                        type="text"
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="edit-bus-number"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Bus number / plate
                      </label>
                      <input
                        id="edit-bus-number"
                        type="text"
                        disabled={missingDriverCols}
                        value={editBusNumber}
                        onChange={(event) => setEditBusNumber(event.target.value)}
                        placeholder="e.g., KA-01-AB-1234"
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none disabled:bg-slate-100"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="edit-bus-capacity"
                        className="block text-sm font-medium text-slate-800"
                      >
                        Seat capacity
                      </label>
                      <input
                        id="edit-bus-capacity"
                        type="number"
                        min={1}
                        max={200}
                        value={editCapacity}
                        onChange={(event) => setEditCapacity(event.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums focus:border-indigo-600 focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="edit-route-driver"
                          className="block text-sm font-medium text-slate-800"
                        >
                          Assigned driver
                        </label>
                        {drivers.length === 0 && onManageUsers && (
                          <button
                            type="button"
                            onClick={onManageUsers}
                            className="cursor-pointer text-xs font-medium text-indigo-700 hover:underline"
                          >
                            Add a driver account
                          </button>
                        )}
                      </div>
                      <select
                        id="edit-route-driver"
                        disabled={missingDriverCols}
                        value={editDriverId}
                        onChange={(event) => setEditDriverId(event.target.value)}
                        className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none disabled:bg-slate-100"
                      >
                        <option value="">Unassigned</option>
                        {drivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.fullName}
                            {d.phone ? ` (${d.phone})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        checked={editActive}
                        onChange={(event) => setEditActive(event.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
                      />
                      <span>Route is active for students &amp; drivers</span>
                    </label>

                    <button
                      type="submit"
                      disabled={savingRoute}
                      className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {savingRoute ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Save className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>Save bus details</span>
                    </button>
                  </div>
                </form>
              </section>

              {/* College & Hostel Endpoints (Admin picks & confirms on map — never guessed) */}
              <section className="rounded-xl border border-slate-200 bg-white p-6">
                <div className="border-b border-slate-200 pb-4">
                  <h2 className="text-lg font-semibold text-slate-900">
                    College &amp; Hostel Endpoints
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Coordinates are never guessed. Choose a point below, click its exact
                    location on the map, and press Confirm so driver arrival prompts and
                    OpenRouteService ETAs use verified pins.
                  </p>
                </div>

                {missingEndpointCols && (
                  <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                    Run <span className="font-mono">014_bus_tracking_eta_push.sql</span>{' '}
                    in Supabase SQL Editor to store confirmed College &amp; Hostel
                    coordinates.
                  </p>
                )}

                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  {/* College endpoint */}
                  <div
                    className={`rounded-lg border p-4 ${
                      mapPickTarget === 'college'
                        ? 'border-indigo-400 bg-indigo-50/40'
                        : 'border-slate-200 bg-slate-50/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <span className="flex h-6 w-6 items-center justify-center rounded bg-indigo-700 text-xs font-bold text-white">
                          C
                        </span>
                        College
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          selectedRoute.collegeConfirmed
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {selectedRoute.collegeConfirmed ? 'Confirmed' : 'Not confirmed'}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                      {selectedRoute.collegeName}
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="any"
                        disabled={missingEndpointCols}
                        value={collegeLatInput}
                        onChange={(e) => setCollegeLatInput(e.target.value)}
                        placeholder="Latitude"
                        aria-label="College latitude"
                        className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs tabular-nums"
                      />
                      <input
                        type="number"
                        step="any"
                        disabled={missingEndpointCols}
                        value={collegeLngInput}
                        onChange={(e) => setCollegeLngInput(e.target.value)}
                        placeholder="Longitude"
                        aria-label="College longitude"
                        className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={missingEndpointCols}
                        onClick={() => {
                          setEditingStopOrder(null);
                          setMapPickTarget((prev) =>
                            prev === 'college' ? 'stop' : 'college'
                          );
                        }}
                        className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium disabled:opacity-50 ${
                          mapPickTarget === 'college'
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {mapPickTarget === 'college' ? 'Picking on map...' : 'Pick on map'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={missingEndpointCols || savingEndpoint === 'college'}
                        onClick={() => void handleConfirmEndpoint('college')}
                        className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                      >
                        {savingEndpoint === 'college' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Confirm College Location</span>
                      </button>
                    </div>
                  </div>

                  {/* Hostel endpoint */}
                  <div
                    className={`rounded-lg border p-4 ${
                      mapPickTarget === 'hostel'
                        ? 'border-emerald-500 bg-emerald-50/40'
                        : 'border-slate-200 bg-slate-50/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <span className="flex h-6 w-6 items-center justify-center rounded bg-emerald-700 text-xs font-bold text-white">
                          H
                        </span>
                        Hostel
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          selectedRoute.hostelConfirmed
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {selectedRoute.hostelConfirmed ? 'Confirmed' : 'Not confirmed'}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                      {selectedRoute.hostelName}
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="any"
                        disabled={missingEndpointCols}
                        value={hostelLatInput}
                        onChange={(e) => setHostelLatInput(e.target.value)}
                        placeholder="Latitude"
                        aria-label="Hostel latitude"
                        className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs tabular-nums"
                      />
                      <input
                        type="number"
                        step="any"
                        disabled={missingEndpointCols}
                        value={hostelLngInput}
                        onChange={(e) => setHostelLngInput(e.target.value)}
                        placeholder="Longitude"
                        aria-label="Hostel longitude"
                        className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={missingEndpointCols}
                        onClick={() => {
                          setEditingStopOrder(null);
                          setMapPickTarget((prev) =>
                            prev === 'hostel' ? 'stop' : 'hostel'
                          );
                        }}
                        className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium disabled:opacity-50 ${
                          mapPickTarget === 'hostel'
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {mapPickTarget === 'hostel' ? 'Picking on map...' : 'Pick on map'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={missingEndpointCols || savingEndpoint === 'hostel'}
                        onClick={() => void handleConfirmEndpoint('hostel')}
                        className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                      >
                        {savingEndpoint === 'hostel' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Confirm Hostel Location</span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>

              {/* Ordered Stops */}
              <section className="rounded-xl border border-slate-200 bg-white p-6">
                <div className="border-b border-slate-200 pb-4">
                  <h2 className="text-lg font-semibold text-slate-900">
                    Route Stops ({selectedStops.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Click anywhere on the map to pick coordinates for{' '}
                    {mapPickTarget === 'college'
                      ? 'College'
                      : mapPickTarget === 'hostel'
                        ? 'Hostel'
                        : editingStopOrder !== null
                          ? `stop #${editingStopOrder}`
                          : 'a new stop'}
                    .
                  </p>
                </div>

                <div className="mt-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                      <MapPin className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                      {mapPickTarget === 'college'
                        ? 'Map picker active: click to place College pin (C), then press Confirm'
                        : mapPickTarget === 'hostel'
                          ? 'Map picker active: click to place Hostel pin (H), then press Confirm'
                          : editingStopOrder !== null
                            ? `Map picker active: editing stop #${editingStopOrder}`
                            : 'Map picker active: click to fill new stop Latitude & Longitude'}
                    </span>
                    {pickMarker && (
                      <span className="font-mono tabular-nums text-slate-500">
                        {pickMarker.lat.toFixed(5)}, {pickMarker.lng.toFixed(5)}
                      </span>
                    )}
                  </div>
                  <BusMap
                    stops={mapStops}
                    endpoints={mapEndpoints}
                    routeCode={selectedRoute.code}
                    selectedStopOrder={editingStopOrder}
                    onSelectStop={(stop) => {
                      const match = selectedStops.find((s) => s.stopOrder === stop.stopOrder);
                      if (match) {
                        setMapPickTarget('stop');
                        startEditStop(match);
                      }
                    }}
                    onMapClick={handleMapPick}
                    pickMarker={pickMarker}
                    heightClassName="h-[340px]"
                  />
                </div>

                {selectedStops.length === 0 ? (
                  <div className="py-8 text-center">
                    <MapPin className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
                    <p className="mt-2 text-sm font-medium text-slate-900">
                      No stops added to {selectedRoute.code} yet
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Use the form below to add pickup stops with GPS coordinates.
                    </p>
                  </div>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-200">
                    {selectedStops.map((stop, idx) => {
                      const isEditing = editingStopOrder === stop.stopOrder;
                      const isBusy = stopBusyOrder === stop.stopOrder;

                      return (
                        <li key={`${stop.routeCode}-${stop.stopOrder}`} className="py-3.5">
                          {isEditing ? (
                            <div className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3.5">
                              <div className="grid gap-3 sm:grid-cols-3">
                                <input
                                  type="text"
                                  aria-label="Edit stop name"
                                  value={editStopName}
                                  onChange={(e) => setEditStopName(e.target.value)}
                                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                                />
                                <input
                                  type="number"
                                  step="any"
                                  aria-label="Edit latitude"
                                  value={editStopLat}
                                  onChange={(e) => setEditStopLat(e.target.value)}
                                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 font-mono tabular-nums"
                                />
                                <input
                                  type="number"
                                  step="any"
                                  aria-label="Edit longitude"
                                  value={editStopLng}
                                  onChange={(e) => setEditStopLng(e.target.value)}
                                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 font-mono tabular-nums"
                                />
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleSaveStopEdit(stop)}
                                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                                >
                                  {isBusy && (
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                  )}
                                  <span>Save stop</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setEditingStopOrder(null)}
                                  className="inline-flex min-h-[34px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700 tabular-nums">
                                  {stop.stopOrder}
                                </span>
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium text-slate-900">
                                    {stop.name}
                                  </p>
                                  <p className="font-mono text-xs text-slate-500 tabular-nums">
                                    {stop.latitude.toFixed(5)}, {stop.longitude.toFixed(5)}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={idx === 0 || isBusy}
                                  onClick={() => void handleMoveStop(idx, -1)}
                                  aria-label={`Move ${stop.name} up`}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === selectedStops.length - 1 || isBusy}
                                  onClick={() => void handleMoveStop(idx, 1)}
                                  aria-label={`Move ${stop.name} down`}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => startEditStop(stop)}
                                  aria-label={`Edit ${stop.name}`}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                >
                                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteStop(stop)}
                                  aria-label={`Delete ${stop.name}`}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <form
                  onSubmit={handleAddStop}
                  className="mt-5 space-y-3 border-t border-slate-200 pt-5"
                >
                  <p className="text-sm font-medium text-slate-900">
                    Add a stop to {selectedRoute.code}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-12">
                    <input
                      type="text"
                      value={stopName}
                      onChange={(e) => setStopName(e.target.value)}
                      placeholder="Stop name (e.g., Main Gate)"
                      aria-label="New stop name"
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 sm:col-span-5"
                    />
                    <input
                      type="number"
                      step="any"
                      value={stopLat}
                      onChange={(e) => setStopLat(e.target.value)}
                      placeholder="Latitude"
                      aria-label="New stop latitude"
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 font-mono tabular-nums placeholder:text-slate-400 sm:col-span-3"
                    />
                    <input
                      type="number"
                      step="any"
                      value={stopLng}
                      onChange={(e) => setStopLng(e.target.value)}
                      placeholder="Longitude"
                      aria-label="New stop longitude"
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 font-mono tabular-nums placeholder:text-slate-400 sm:col-span-2"
                    />
                    <button
                      type="submit"
                      disabled={savingStop}
                      className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 sm:col-span-2"
                    >
                      {savingStop ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>Add</span>
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </div>
      )}

      {/* Add Bus / Route Modal */}
      {addModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-bus-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget && !creatingRoute) {
              setAddModalOpen(false);
            }
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 id="add-bus-title" className="text-lg font-semibold text-slate-900">
                  Add Bus / Route
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Create a route and optionally assign a driver right away.
                </p>
              </div>
              <button
                type="button"
                disabled={creatingRoute}
                onClick={() => setAddModalOpen(false)}
                aria-label="Close modal"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateRoute} className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-route-code"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Route code
                  </label>
                  <input
                    id="new-route-code"
                    type="text"
                    required
                    disabled={creatingRoute}
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="e.g., R1 or BUS-01"
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-mono uppercase text-slate-900 placeholder:normal-case placeholder:font-sans placeholder:text-slate-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-route-capacity"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Capacity
                  </label>
                  <input
                    id="new-route-capacity"
                    type="number"
                    min={1}
                    max={200}
                    disabled={creatingRoute}
                    value={newCapacity}
                    onChange={(e) => setNewCapacity(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="new-route-name"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Route name
                  </label>
                  <input
                    id="new-route-name"
                    type="text"
                    required
                    disabled={creatingRoute}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g., Hostel North to Main Campus"
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-bus-number"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Bus number <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="new-bus-number"
                    type="text"
                    disabled={creatingRoute || missingDriverCols}
                    value={newBusNumber}
                    onChange={(e) => setNewBusNumber(e.target.value)}
                    placeholder="e.g., KA-01-AB-1234"
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 disabled:bg-slate-100"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-route-driver"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Driver <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <select
                    id="new-route-driver"
                    disabled={creatingRoute || missingDriverCols}
                    value={newDriverId}
                    onChange={(e) => setNewDriverId(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                  >
                    <option value="">Unassigned</option>
                    {drivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {addFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
                  <span>{addFormError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={creatingRoute}
                  onClick={() => setAddModalOpen(false)}
                  className="min-h-[40px] cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingRoute}
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {creatingRoute ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Create route</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
