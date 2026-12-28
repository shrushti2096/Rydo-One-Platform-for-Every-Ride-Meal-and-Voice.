import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { isMissingTableError } from '../../lib/complaints';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import {
  ROLE_LABELS,
  VALID_USER_ROLES,
  type ProfileRow,
  type UserRole,
} from '../../types';

interface AdminUsersProps {
  onBackToDashboard?: () => void;
}

const MIN_PASSWORD_LENGTH = 8;

function normalizeRole(rawRole: string | null | undefined): UserRole {
  const cleaned = (rawRole ?? '').trim().toLowerCase();
  if (cleaned === 'mess_staff') return 'mess';
  if (VALID_USER_ROLES.includes(cleaned as UserRole)) {
    return cleaned as UserRole;
  }
  return 'student';
}

function generateTempPassword(length = 12): string {
  const alphabet =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let output = '';
  for (let i = 0; i < bytes.length; i += 1) {
    output += alphabet[bytes[i] % alphabet.length];
  }
  return output;
}

function extractFunctionError(error: unknown, data: unknown): string {
  if (data && typeof data === 'object' && 'error' in data) {
    const candidate = (data as { error?: unknown }).error;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate;
    }
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = String((error as { message?: unknown }).message ?? '');
    if (/not found|404|failed to fetch|edge function/i.test(msg)) {
      return 'Could not reach the create-user Edge Function. Deploy supabase/functions/create-user to your Supabase project with SUPABASE_SERVICE_ROLE_KEY set, then try again.';
    }
    if (msg.trim()) return msg;
  }
  return 'Could not create the user account. Please check the details and try again.';
}

export default function AdminUsers({ onBackToDashboard }: AdminUsersProps) {
  const { user: currentAdmin } = useAuth();

  const [rows, setRows] = useState<ProfileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'deactivated'>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deactivatedIds, setDeactivatedIds] = useState<Set<string>>(() => new Set());
  const [deactivationTableMissing, setDeactivationTableMissing] = useState(false);

  // Add user modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<UserRole>('student');
  const [studentId, setStudentId] = useState('');
  const [hostel, setHostel] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Edit user modal state
  const [editingUser, setEditingUser] = useState<ProfileRow | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('student');
  const [editStudentId, setEditStudentId] = useState('');
  const [editHostel, setEditHostel] = useState('');
  const [editRoomNumber, setEditRoomNumber] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editFormError, setEditFormError] = useState<string | null>(null);
  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoadError(null);
    if (!isSupabaseConfigured) {
      setLoadError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [profilesRes, deactivatedRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, full_name, role, student_id, hostel, room_number, phone')
          .order('full_name', { ascending: true }),
        supabase.from('deactivated_users').select('user_id'),
      ]);

      if (profilesRes.error) {
        setLoadError(
          profilesRes.error.message ||
            'Could not load users. Verify your admin role has permission to read profiles.'
        );
        return;
      }

      if (deactivatedRes.error) {
        if (isMissingTableError(deactivatedRes.error)) {
          setDeactivationTableMissing(true);
        }
        setDeactivatedIds(new Set());
      } else {
        setDeactivationTableMissing(false);
        const ids = new Set<string>();
        for (const r of (deactivatedRes.data ?? []) as Array<{ user_id?: string | null }>) {
          if (r.user_id) ids.add(r.user_id);
        }
        setDeactivatedIds(ids);
      }

      setRows((profilesRes.data ?? []) as ProfileRow[]);
    } catch {
      setLoadError(
        'Unable to reach Supabase right now. Check your connection and try again.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (!modalOpen && !editingUser) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !creating && !savingEdit) {
        setModalOpen(false);
        setEditingUser(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, editingUser, creating, savingEdit]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      const normalized = normalizeRole(row.role);
      const isDeactivated = deactivatedIds.has(row.id);
      if (roleFilter !== 'all' && normalized !== roleFilter) {
        return false;
      }
      if (statusFilter === 'active' && isDeactivated) return false;
      if (statusFilter === 'deactivated' && !isDeactivated) return false;
      if (!q) return true;
      return [
        row.full_name,
        row.student_id,
        row.hostel,
        row.room_number,
        row.phone,
        ROLE_LABELS[normalized],
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q));
    });
  }, [rows, searchQuery, roleFilter, statusFilter, deactivatedIds]);

  function openAddModal() {
    setFormError(null);
    setFullName('');
    setEmail('');
    setPassword('');
    setShowPassword(false);
    setRole('student');
    setStudentId('');
    setHostel('');
    setRoomNumber('');
    setPhone('');
    setModalOpen(true);
  }

  async function handleRoleChange(target: ProfileRow, nextRole: UserRole) {
    setBannerError(null);
    setBannerSuccess(null);

    if (currentAdmin && target.id === currentAdmin.id) {
      setBannerError('You cannot change your own admin role from this page.');
      return;
    }

    const previousRole = normalizeRole(target.role);
    if (previousRole === nextRole) return;

    setUpdatingId(target.id);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ role: nextRole })
        .eq('id', target.id);

      if (error) {
        setBannerError(
          error.message ||
            'Could not update role. Make sure admin update policies are configured on public.profiles.'
        );
        return;
      }

      setRows((prev) =>
        prev.map((row) =>
          row.id === target.id ? { ...row, role: nextRole } : row
        )
      );
      setBannerSuccess(
        `Updated ${target.full_name || 'user'} to ${ROLE_LABELS[nextRole]}.`
      );
    } catch {
      setBannerError(
        'Unable to reach Supabase right now. Check your connection and try again.'
      );
    } finally {
      setUpdatingId(null);
    }
  }

  function openEditModal(target: ProfileRow) {
    setEditFormError(null);
    setEditingUser(target);
    setEditFullName(target.full_name ?? '');
    setEditRole(normalizeRole(target.role));
    setEditStudentId(target.student_id ?? '');
    setEditHostel(target.hostel ?? '');
    setEditRoomNumber(target.room_number ?? '');
    setEditPhone(target.phone ?? '');
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingUser) return;
    setEditFormError(null);
    setBannerError(null);
    setBannerSuccess(null);

    const trimmedName = editFullName.trim();
    if (!trimmedName) {
      setEditFormError('Full name cannot be empty.');
      return;
    }

    const isSelf = Boolean(currentAdmin && editingUser.id === currentAdmin.id);
    setSavingEdit(true);
    try {
      const payload: Record<string, unknown> = {
        full_name: trimmedName,
        student_id: editStudentId.trim() || null,
        hostel: editHostel.trim() || null,
        room_number: editRoomNumber.trim() || null,
        phone: editPhone.trim() || null,
      };
      if (!isSelf) {
        payload.role = editRole;
      }

      const { error } = await supabase
        .from('profiles')
        .update(payload)
        .eq('id', editingUser.id);

      if (error) {
        setEditFormError(error.message || 'Could not update user profile.');
        return;
      }

      setRows((prev) =>
        prev.map((row) =>
          row.id === editingUser.id
            ? {
                ...row,
                full_name: trimmedName,
                role: isSelf ? row.role : editRole,
                student_id: editStudentId.trim() || null,
                hostel: editHostel.trim() || null,
                room_number: editRoomNumber.trim() || null,
                phone: editPhone.trim() || null,
              }
            : row
        )
      );
      setEditingUser(null);
      setBannerSuccess(`Updated details for ${trimmedName}.`);
    } catch {
      setEditFormError('Unable to reach Supabase right now. Try again.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleDeactivation(target: ProfileRow) {
    if (currentAdmin && target.id === currentAdmin.id) {
      setBannerError('You cannot deactivate your own admin account.');
      return;
    }
    setBannerError(null);
    setBannerSuccess(null);
    setUpdatingId(target.id);

    const currentlyDeactivated = deactivatedIds.has(target.id);

    try {
      if (currentlyDeactivated) {
        const { error } = await supabase
          .from('deactivated_users')
          .delete()
          .eq('user_id', target.id);

        if (error) {
          if (isMissingTableError(error)) {
            setDeactivationTableMissing(true);
            setBannerError(
              'Run supabase/migrations/008_admin_buses_and_users.sql in Supabase SQL Editor to enable account deactivation.'
            );
            return;
          }
          setBannerError(error.message || 'Could not reactivate account.');
          return;
        }

        setDeactivatedIds((prev) => {
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
        setBannerSuccess(`Reactivated ${target.full_name || 'user'}.`);
      } else {
        const { error } = await supabase.from('deactivated_users').upsert({
          user_id: target.id,
          deactivated_by: currentAdmin?.id ?? null,
          deactivated_at: new Date().toISOString(),
        });

        if (error) {
          if (isMissingTableError(error)) {
            setDeactivationTableMissing(true);
            setBannerError(
              'Run supabase/migrations/008_admin_buses_and_users.sql in Supabase SQL Editor to enable account deactivation.'
            );
            return;
          }
          setBannerError(error.message || 'Could not deactivate account.');
          return;
        }

        setDeactivatedIds((prev) => {
          const next = new Set(prev);
          next.add(target.id);
          return next;
        });
        setConfirmDeactivateId(null);
        setBannerSuccess(`Deactivated ${target.full_name || 'user'}.`);
      }
    } catch {
      setBannerError('Unable to reach Supabase right now. Try again.');
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleCreateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setBannerError(null);
    setBannerSuccess(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName) {
      setFormError('Please enter a full name.');
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setFormError(
        `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
      );
      return;
    }

    if (!isSupabaseConfigured) {
      setFormError(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
      );
      return;
    }

    setCreating(true);
    try {
      const { data, error } = await supabase.functions.invoke('create-user', {
        body: {
          full_name: trimmedName,
          email: trimmedEmail,
          password,
          role,
          student_id: studentId.trim() || null,
          hostel: hostel.trim() || null,
          room_number: roomNumber.trim() || null,
          phone: phone.trim() || null,
        },
      });

      if (error || (data && typeof data === 'object' && 'error' in data && data.error)) {
        setFormError(extractFunctionError(error, data));
        return;
      }

      setModalOpen(false);
      setBannerSuccess(
        `Added ${trimmedName} (${trimmedEmail}) as ${ROLE_LABELS[role]}.`
      );
      await loadUsers();
    } catch (caught) {
      setFormError(extractFunctionError(caught, null));
    } finally {
      setCreating(false);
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
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
              Manage Users
            </h1>
            <p className="mt-1 text-sm text-slate-600 tabular-nums">
              Add, edit, deactivate accounts, and assign roles.{' '}
              {!loading && `${rows.length} total profile${rows.length === 1 ? '' : 's'}.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={loading}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span>Add user</span>
            </button>
          </div>
        </header>
      </div>

      {(bannerError || loadError) && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
            aria-hidden="true"
          />
          <span>{bannerError ?? loadError}</span>
        </div>
      )}

      {bannerSuccess && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
            aria-hidden="true"
          />
          <span>{bannerSuccess}</span>
        </div>
      )}

      {/* Search & Filter */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search by name, student ID, hostel, room, or phone..."
            className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white py-2 pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
          />
        </div>

        <select
          aria-label="Filter by role"
          value={roleFilter}
          onChange={(event) =>
            setRoleFilter(event.target.value as 'all' | UserRole)
          }
          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
        >
          <option value="all">All roles</option>
          {VALID_USER_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as 'all' | 'active' | 'deactivated')
          }
          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="deactivated">Deactivated</option>
        </select>
      </div>

      {deactivationTableMissing && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          Run <span className="font-mono">008_admin_buses_and_users.sql</span> in your Supabase SQL Editor to enable account deactivation status (without modifying <span className="font-mono">public.profiles</span>).
        </div>
      )}

      {/* Users Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="flex items-center justify-center gap-2.5 px-6 py-16 text-sm text-slate-600">
            <Loader2
              className="h-4 w-4 animate-spin text-indigo-700"
              aria-hidden="true"
            />
            <span>Loading users...</span>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900">
              {rows.length === 0 ? 'No users found' : 'No matching users'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {rows.length === 0
                ? 'Click "Add user" to create your first student or staff account.'
                : 'Try adjusting your search query or role filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Student ID</th>
                  <th className="px-5 py-3">Hostel / Room</th>
                  <th className="px-5 py-3">Phone</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.map((row) => {
                  const rowRole = normalizeRole(row.role);
                  const isSelf = Boolean(currentAdmin && row.id === currentAdmin.id);
                  const isUpdating = updatingId === row.id;
                  const isDeactivated = deactivatedIds.has(row.id);
                  const confirming = confirmDeactivateId === row.id;

                  return (
                    <tr
                      key={row.id}
                      className={
                        isDeactivated ? 'bg-slate-50/70 opacity-75' : 'hover:bg-slate-50/60'
                      }
                    >
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-slate-900">
                          {row.full_name?.trim() || 'Unnamed user'}
                          {isSelf && (
                            <span className="ml-2 text-xs font-normal text-indigo-700">
                              (You)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 tabular-nums">
                        {row.student_id || '—'}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700">
                        {row.hostel || row.room_number ? (
                          <span>
                            {row.hostel || '—'}
                            {row.room_number ? (
                              <span className="tabular-nums">
                                {' '}
                                · {row.room_number}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700 tabular-nums">
                        {row.phone || '—'}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 text-xs font-medium ${
                            isDeactivated
                              ? 'border border-rose-200 bg-rose-50 text-rose-700'
                              : 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {isDeactivated ? 'Deactivated' : 'Active'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Role for ${row.full_name || 'user'}`}
                            value={rowRole}
                            disabled={isSelf || isUpdating}
                            onChange={(event) =>
                              void handleRoleChange(
                                row,
                                event.target.value as UserRole
                              )
                            }
                            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                          >
                            {VALID_USER_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </select>
                          {isUpdating && (
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin text-indigo-700"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => openEditModal(row)}
                            className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>Edit</span>
                          </button>

                          {!isSelf && (
                            isDeactivated ? (
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => void handleToggleDeactivation(row)}
                                className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                              >
                                <UserCheck className="h-3 w-3" aria-hidden="true" />
                                <span>Activate</span>
                              </button>
                            ) : confirming ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => void handleToggleDeactivation(row)}
                                  className="inline-flex min-h-[32px] cursor-pointer items-center rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  disabled={isUpdating}
                                  onClick={() => setConfirmDeactivateId(null)}
                                  className="inline-flex min-h-[32px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() => setConfirmDeactivateId(row.id)}
                                className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                              >
                                <UserX className="h-3 w-3" aria-hidden="true" />
                                <span>Deactivate</span>
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add User Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-user-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget && !creating) {
              setModalOpen(false);
            }
          }}
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2
                  id="add-user-title"
                  className="text-lg font-semibold text-slate-900"
                >
                  Add Student or Staff
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Create a new login account and assign its role in one step.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={creating}
                aria-label="Close modal"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} noValidate className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="new-user-name"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Full name
                  </label>
                  <input
                    id="new-user-name"
                    type="text"
                    required
                    disabled={creating}
                    value={fullName}
                    onChange={(event) => {
                      setFullName(event.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g., Asha Kulkarni"
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="new-user-email"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Email address
                  </label>
                  <input
                    id="new-user-email"
                    type="email"
                    required
                    disabled={creating}
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="user@hostel.edu"
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-user-role"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Role
                  </label>
                  <select
                    id="new-user-role"
                    disabled={creating}
                    value={role}
                    onChange={(event) => setRole(event.target.value as UserRole)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  >
                    {VALID_USER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-user-student-id"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Student ID{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="new-user-student-id"
                    type="text"
                    disabled={creating}
                    value={studentId}
                    onChange={(event) => setStudentId(event.target.value)}
                    placeholder="e.g., STU2025014"
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="new-user-password"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Temporary password
                    </label>
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => {
                        setPassword(generateTempPassword());
                        setShowPassword(true);
                        if (formError) setFormError(null);
                      }}
                      className="cursor-pointer text-xs font-medium text-indigo-700 hover:text-indigo-800 hover:underline disabled:cursor-not-allowed"
                    >
                      Generate strong password
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="new-user-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      disabled={creating}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                      className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white py-2 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center text-slate-500 hover:text-slate-800"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-user-hostel"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Hostel{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="new-user-hostel"
                    type="text"
                    disabled={creating}
                    value={hostel}
                    onChange={(event) => setHostel(event.target.value)}
                    placeholder="e.g., Block A"
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-user-room"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Room number{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="new-user-room"
                    type="text"
                    disabled={creating}
                    value={roomNumber}
                    onChange={(event) => setRoomNumber(event.target.value)}
                    placeholder="e.g., 204"
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="new-user-phone"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Phone number{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="new-user-phone"
                    type="tel"
                    disabled={creating}
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="e.g., +91 98765 43210"
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600/20 disabled:bg-slate-100"
                  />
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
                    aria-hidden="true"
                  />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={creating}
                  className="min-h-[42px] cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                >
                  {creating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Creating...</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" aria-hidden="true" />
                      <span>Create user</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-user-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget && !savingEdit) {
              setEditingUser(null);
            }
          }}
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 id="edit-user-title" className="text-lg font-semibold text-slate-900">
                  Edit User
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Update profile details and role assignment.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                disabled={savingEdit}
                aria-label="Close modal"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} noValidate className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="edit-user-name"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Full name
                  </label>
                  <input
                    id="edit-user-name"
                    type="text"
                    required
                    disabled={savingEdit}
                    value={editFullName}
                    onChange={(event) => setEditFullName(event.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-user-role"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Role
                  </label>
                  <select
                    id="edit-user-role"
                    disabled={
                      savingEdit ||
                      Boolean(currentAdmin && editingUser.id === currentAdmin.id)
                    }
                    value={editRole}
                    onChange={(event) => setEditRole(event.target.value as UserRole)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                  >
                    {VALID_USER_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-user-student-id"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Student ID
                  </label>
                  <input
                    id="edit-user-student-id"
                    type="text"
                    disabled={savingEdit}
                    value={editStudentId}
                    onChange={(event) => setEditStudentId(event.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-user-hostel"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Hostel
                  </label>
                  <input
                    id="edit-user-hostel"
                    type="text"
                    disabled={savingEdit}
                    value={editHostel}
                    onChange={(event) => setEditHostel(event.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-user-room"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Room number
                  </label>
                  <input
                    id="edit-user-room"
                    type="text"
                    disabled={savingEdit}
                    value={editRoomNumber}
                    onChange={(event) => setEditRoomNumber(event.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="edit-user-phone"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Phone number
                  </label>
                  <input
                    id="edit-user-phone"
                    type="tel"
                    disabled={savingEdit}
                    value={editPhone}
                    onChange={(event) => setEditPhone(event.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              {editFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                  <span>{editFormError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  disabled={savingEdit}
                  className="min-h-[40px] cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {savingEdit && (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  )}
                  <span>Save changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
