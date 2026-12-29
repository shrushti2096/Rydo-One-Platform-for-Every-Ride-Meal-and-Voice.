import {
  createContext,
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { Session } from '@supabase/supabase-js';
import { disableBusPushNotifications } from '../lib/push';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  VALID_USER_ROLES,
  type ProfileRow,
  type UserProfile,
  type UserRole,
} from '../types';

export interface AuthContextValue {
  user: UserProfile | null;
  profile: ProfileRow | null;
  session: Session | null;
  loading: boolean;
  profileError: string | null;
  isPasswordRecovery: boolean;
  setUser: (user: UserProfile | null) => void;
  signIn: (
    email: string,
    password: string
  ) => Promise<{ user: UserProfile | null; error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<UserProfile | null>;
  clearPasswordRecovery: () => void;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function parseRole(rawRole: string | null | undefined): UserRole | null {
  if (!rawRole) return null;
  const normalized = rawRole.trim().toLowerCase();
  if (normalized === 'mess_staff') return 'mess';
  if (VALID_USER_ROLES.includes(normalized as UserRole)) {
    return normalized as UserRole;
  }
  return null;
}

function mapProfileRow(row: ProfileRow, email: string): {
  profileUser: UserProfile | null;
  error: string | null;
} {
  const role = parseRole(row.role);
  if (!role) {
    return {
      profileUser: null,
      error: `Your account role ("${row.role ?? 'none'}") is not recognized. Please contact your hostel admin.`,
    };
  }

  const fullName = row.full_name?.trim() || email.split('@')[0];

  return {
    profileUser: {
      id: row.id,
      email,
      fullName,
      role,
      studentId: row.student_id ?? undefined,
      hostel: row.hostel ?? undefined,
      hostelBlock: row.hostel ?? undefined,
      roomNumber: row.room_number ?? undefined,
      phone: row.phone ?? undefined,
    },
    error: null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  const loadProfileForSession = useCallback(
    async (
      nextSession: Session | null
    ): Promise<{ user: UserProfile | null; error: string | null }> => {
      if (!nextSession?.user) {
        setProfile(null);
        setUser(null);
        setProfileError(null);
        return { user: null, error: null };
      }

      const authUser = nextSession.user;
      const email = authUser.email ?? '';

      const { data: deactivatedRow, error: deactivatedError } = await supabase
        .from('deactivated_users')
        .select('user_id')
        .eq('user_id', authUser.id)
        .maybeSingle();

      const missingDeactivatedTable =
        deactivatedError &&
        (deactivatedError.code === 'PGRST205' ||
          deactivatedError.code === '42P01' ||
          /could not find the table|does not exist|schema cache/i.test(
            deactivatedError.message ?? ''
          ));

      if (!missingDeactivatedTable && !deactivatedError && deactivatedRow) {
        const message =
          'Your account has been deactivated. Please contact your hostel admin.';
        await supabase.auth.signOut().catch(() => undefined);
        setSession(null);
        setProfile(null);
        setUser(null);
        setProfileError(message);
        return { user: null, error: message };
      }

      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role, student_id, hostel, room_number, phone')
        .eq('id', authUser.id)
        .maybeSingle();

      if (error) {
        const message =
          'Could not load your profile from public.profiles. Please contact your hostel admin.';
        setProfile(null);
        setUser(null);
        setProfileError(message);
        return { user: null, error: message };
      }

      if (!data) {
        const message =
          'No profile record was found for this account in public.profiles. Please contact your hostel admin.';
        setProfile(null);
        setUser(null);
        setProfileError(message);
        return { user: null, error: message };
      }

      const row = data as ProfileRow;
      setProfile(row);

      const mapped = mapProfileRow(row, email);
      if (mapped.error || !mapped.profileUser) {
        setUser(null);
        setProfileError(mapped.error);
        return { user: null, error: mapped.error };
      }

      setUser(mapped.profileUser);
      setProfileError(null);
      return { user: mapped.profileUser, error: null };
    },
    []
  );

  useEffect(() => {
    let active = true;

    if (!isSupabaseConfigured) {
      setLoading(false);
      return () => {
        active = false;
      };
    }

    async function bootstrap() {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession();

        if (!active) return;
        setSession(initialSession);
        await loadProfileForSession(initialSession);
      } catch {
        if (!active) return;
        setSession(null);
        setProfile(null);
        setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    }

    void bootstrap();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;

      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }

      if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
        setSession(null);
        setProfile(null);
        setUser(null);
        setLoading(false);
        return;
      }

      setSession(nextSession);

      // Avoid blocking Supabase's internal auth callback lock; load profile asynchronously.
      if (nextSession?.user && event !== 'PASSWORD_RECOVERY') {
        window.setTimeout(() => {
          if (active) {
            void loadProfileForSession(nextSession);
          }
        }, 0);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [loadProfileForSession]);

  const signIn = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{ user: UserProfile | null; error: string | null }> => {
      if (!isSupabaseConfigured) {
        return {
          user: null,
          error:
            'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
        };
      }

      setProfileError(null);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        return {
          user: null,
          error: error.message || 'Invalid email or password.',
        };
      }

      setIsPasswordRecovery(false);
      setSession(data.session);

      const loaded = await loadProfileForSession(data.session);
      if (loaded.error) {
        return { user: null, error: loaded.error };
      }
      return { user: loaded.user, error: null };
    },
    [loadProfileForSession]
  );

  const signOut = useCallback(async () => {
    // Remove this device's push subscription while the JWT is still valid under RLS
    if (isSupabaseConfigured) {
      await disableBusPushNotifications(user?.id).catch(() => undefined);
    }

    try {
      window.sessionStorage.removeItem('smart-hostel-access-token');
    } catch {
      // Ignore storage errors.
    }

    if (isSupabaseConfigured) {
      await supabase.auth.signOut().catch(() => undefined);
    }

    setIsPasswordRecovery(false);
    setSession(null);
    setProfile(null);
    setUser(null);
    setProfileError(null);
  }, [user?.id]);

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    const {
      data: { session: currentSession },
    } = await supabase.auth.getSession();
    setSession(currentSession);
    const loaded = await loadProfileForSession(currentSession);
    return loaded.user;
  }, [loadProfileForSession]);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        session,
        loading,
        profileError,
        isPasswordRecovery,
        setUser,
        signIn,
        signOut,
        refreshProfile,
        clearPasswordRecovery,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
