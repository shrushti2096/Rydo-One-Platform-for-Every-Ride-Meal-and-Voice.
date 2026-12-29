import { supabase } from '../lib/supabase';
import type { UserRole } from '../types';

export interface CreateUserPayload {
  email: string;
  password: string;
  fullName: string;
  role: UserRole;
  studentId?: string;
  hostel?: string;
  roomNumber?: string;
  phone?: string;
}

export async function fetchAllProfiles() {
  return supabase
    .from('profiles')
    .select('id, full_name, role, student_id, hostel, room_number, phone')
    .order('full_name', { ascending: true });
}

export async function fetchDeactivatedUserIds() {
  return supabase.from('deactivated_users').select('user_id');
}

export async function checkUserDeactivated(userId: string) {
  return supabase
    .from('deactivated_users')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();
}

export async function invokeCreateUser(payload: CreateUserPayload) {
  return supabase.functions.invoke('create-user', {
    body: payload,
  });
}
