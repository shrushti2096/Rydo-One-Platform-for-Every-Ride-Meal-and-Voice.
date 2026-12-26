export type UserRole =
  | 'student'
  | 'driver'
  | 'mess'
  | 'coordinator'
  | 'warden'
  | 'admin';

export const VALID_USER_ROLES: UserRole[] = [
  'student',
  'driver',
  'mess',
  'coordinator',
  'warden',
  'admin',
];

export const ROLE_LABELS: Record<UserRole, string> = {
  student: 'Student',
  driver: 'Driver',
  mess: 'Mess Staff',
  coordinator: 'Coordinator',
  warden: 'Warden',
  admin: 'Admin',
};

export const ROLE_HOME_PATHS: Record<UserRole, string> = {
  student: '/student',
  driver: '/driver',
  mess: '/mess',
  coordinator: '/coordinator',
  warden: '/warden',
  admin: '/admin',
};

/** Exact shape of the existing public.profiles table. */
export interface ProfileRow {
  id: string;
  full_name: string | null;
  role: string | null;
  student_id: string | null;
  hostel: string | null;
  room_number: string | null;
  phone: string | null;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  studentId?: string;
  hostel?: string;
  hostelBlock?: string;
  roomNumber?: string;
  phone?: string;
}

export type ComplaintStatus =
  | 'pending'
  | 'in_progress'
  | 'resolved'
  | 'escalated';

export interface Complaint {
  id: string;
  title: string;
  description: string;
  category: string;
  status: ComplaintStatus;
  createdAt: string;
}

export interface BusLocation {
  routeId: string;
  latitude: number;
  longitude: number;
  updatedAt: string;
}
