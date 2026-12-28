import type { ComplaintStatus } from '../types';

export type ComplaintPriority = 'normal' | 'urgent';
export type ComplaintDomain = 'room_other' | 'bus' | 'mess';
export type ApprovalState = 'awaiting_review' | 'approved' | 'rejected' | 'private';

export const VALID_COMPLAINT_STATUSES: ComplaintStatus[] = [
  'pending',
  'in_progress',
  'resolved',
  'escalated',
];

export const STATUS_LABELS: Record<ComplaintStatus, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  escalated: 'Escalated',
};

export const URGENT_SLA_HOURS = 24;
export const NORMAL_SLA_HOURS = 72;

export function isMissingTableError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === 'PGRST205' || error.code === '42P01') return true;
  return /could not find the table|does not exist|schema cache/i.test(
    error.message ?? ''
  );
}

export function isMissingColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === 'PGRST204' || error.code === '42703') return true;
  return /could not find the .* column|column .* does not exist/i.test(
    error.message ?? ''
  );
}

export function parseStatus(raw?: string | null): ComplaintStatus {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (VALID_COMPLAINT_STATUSES.includes(cleaned as ComplaintStatus)) {
    return cleaned as ComplaintStatus;
  }
  return 'pending';
}

export function parsePriority(raw?: string | null): ComplaintPriority {
  return (raw ?? '').trim().toLowerCase() === 'urgent' ? 'urgent' : 'normal';
}

export function isBusCategory(category?: string | null): boolean {
  return /\b(bus|transport|shuttle)\b/i.test(category ?? '');
}

export function isMessCategory(category?: string | null): boolean {
  return /\b(mess|food|dining|canteen|meal)\b/i.test(category ?? '');
}

export function isBusOrMessCategory(category?: string | null): boolean {
  return isBusCategory(category) || isMessCategory(category);
}

export function getComplaintDomain(category?: string | null): ComplaintDomain {
  if (isBusCategory(category)) return 'bus';
  if (isMessCategory(category)) return 'mess';
  return 'room_other';
}

export function getDomainLabel(domain: ComplaintDomain): string {
  if (domain === 'bus') return 'Bus / Transport';
  if (domain === 'mess') return 'Mess / Food';
  return 'Room & Other';
}

export function isPrivateOrSensitiveComplaint(row: {
  is_public?: boolean | null;
  is_sensitive?: boolean | null;
  approved?: boolean | null;
  category?: string | null;
}): boolean {
  if (row.is_sensitive === true) return true;
  // Explicitly marked non-public without being rejected via moderation.
  if (row.is_public === false && row.approved !== false) return true;
  if (
    /\b(sensitive|private|harass|ragging|bully|abuse|assault|medical|mental|personal)\b/i.test(
      row.category ?? ''
    )
  ) {
    return true;
  }
  return false;
}

export function getApprovalState(row: {
  is_public?: boolean | null;
  is_sensitive?: boolean | null;
  approved?: boolean | null;
  category?: string | null;
}): ApprovalState {
  if (isPrivateOrSensitiveComplaint(row)) return 'private';
  if (row.approved === true && row.is_public !== false) return 'approved';
  if (row.approved === false) return 'rejected';
  return 'awaiting_review';
}

export function computeAgeHours(createdAt: string, nowMs = Date.now()): number {
  const createdMs = Date.parse(createdAt);
  if (Number.isNaN(createdMs)) return 0;
  return Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60));
}

export function computeIsOverdue(
  status: ComplaintStatus,
  priority: ComplaintPriority,
  ageHours: number
): boolean {
  const slaHours = priority === 'urgent' ? URGENT_SLA_HOURS : NORMAL_SLA_HOURS;
  return status !== 'resolved' && ageHours >= slaHours;
}

export function formatAge(ageHours: number): string {
  if (ageHours < 1) return 'Just now';
  if (ageHours < 24) return `${Math.floor(ageHours)}h ago`;
  const days = Math.floor(ageHours / 24);
  return `${days}d ago`;
}

export function formatRoleLabel(rawRole?: string | null): string {
  const lower = (rawRole ?? '').toLowerCase().trim();
  if (lower === 'warden') return 'Warden';
  if (lower === 'coordinator' || lower === 'bus_coordinator') return 'Bus Coordinator';
  if (lower === 'mess' || lower === 'mess_staff') return 'Mess Team';
  if (lower === 'driver') return 'Transport Team';
  if (lower === 'admin') return 'Administration';
  return 'Hostel Staff';
}

export const COMPLAINTS_SQL_SETUP = `-- Run /supabase/migrations/004_complaints.sql in the Supabase SQL Editor.
create extension if not exists pgcrypto;

create or replace function public.current_app_role()
returns text language sql stable security definer set search_path = public as $$
  select lower(coalesce(p.role, '')) from public.profiles p where p.id = auth.uid() limit 1;
$$;

create or replace function public.is_bus_category(cat text)
returns boolean language sql immutable as $$
  select coalesce(cat, '') ~* '\\m(bus|transport|shuttle)\\M';
$$;

create or replace function public.is_mess_category(cat text)
returns boolean language sql immutable as $$
  select coalesce(cat, '') ~* '\\m(mess|food|dining|canteen|meal)\\M';
$$;

create or replace function public.is_room_or_other_category(cat text)
returns boolean language sql immutable as $$
  select not (public.is_bus_category(cat) or public.is_mess_category(cat));
$$;

create table if not exists public.complaints (
  id uuid primary key default gen_random_uuid(),
  tracking_code_hash text unique not null,
  title text not null check (char_length(trim(title)) between 1 and 120),
  description text not null check (char_length(trim(description)) between 3 and 2000),
  category text not null default 'Safety / Other',
  priority text not null default 'normal' check (priority in ('normal', 'urgent')),
  location text,
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'resolved', 'escalated')),
  resolution_note text,
  is_public boolean not null default false,
  approved boolean,
  is_sensitive boolean not null default false,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sensitive_cannot_be_public check (not (is_sensitive = true and (is_public = true or approved = true)))
);

create table if not exists public.complaint_replies (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references public.complaints(id) on delete cascade,
  responder_role text not null check (responder_role in ('warden', 'coordinator', 'mess', 'driver', 'admin')),
  message text not null,
  created_at timestamptz not null default now()
);

alter table public.complaints enable row level security;
alter table public.complaint_replies enable row level security;`;
