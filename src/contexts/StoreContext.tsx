import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import type { SupabaseClient, User as AuthUser } from '@supabase/supabase-js';
import { getSupabaseClient } from '../utils/supabaseSync';
import { DB } from '../utils/storage';
import type { SupabaseConfig } from '../types';

export type StoreRole = 'owner' | 'admin' | 'cashier';
export type LicenseStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type LicensePlan = 'basic' | 'pro';

export interface StoreRecord {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  receipt_header?: string | null;
  receipt_footer?: string | null;
  license_status: LicenseStatus;
  license_plan: LicensePlan;
  license_expires_at: string;
  max_cashiers: number;
  created_at?: string;
}

export interface StoreMembership {
  id: string;
  store_id: string;
  user_id: string;
  full_name: string;
  role: StoreRole;
  is_active: boolean;
  store: StoreRecord;
}

interface StoreContextValue {
  supabase: SupabaseClient | null;
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  memberships: StoreMembership[];
  stores: StoreRecord[];
  activeStoreId: string | null;
  currentStore: StoreRecord | null;
  currentMember: StoreMembership | null;
  userRole: StoreRole | null;
  isSuperAdmin: boolean;
  isStoreLicensed: boolean;
  daysRemaining: number;
  switchStore: (storeId: string) => void;
  refreshStores: () => Promise<void>;
  signInWithEmail: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  signUpWithEmail: (
    email: string,
    password: string,
    fullName?: string
  ) => Promise<{ ok: boolean; needsEmailConfirm?: boolean; error?: string }>;
  logout: () => Promise<void>;
}

const ACTIVE_STORE_STORAGE_KEY = 'aq_active_store_id';

const StoreContext = createContext<StoreContextValue | undefined>(undefined);

function resolveSupabaseClient(propClient?: SupabaseClient | null): SupabaseClient | null {
  if (propClient !== undefined) {
    if (propClient) return propClient;
  }

  const savedCfg = DB.get<SupabaseConfig>('supabaseConfig', {
    url: '',
    anonKey: '',
    connected: false
  });
  if (savedCfg?.url && savedCfg?.anonKey && savedCfg?.connected) {
    return getSupabaseClient(savedCfg.url, savedCfg.anonKey);
  }

  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const envKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (envUrl && envKey) {
    return getSupabaseClient(envUrl, envKey);
  }

  return getSupabaseClient();
}

export function computeLicenseInfo(store: StoreRecord | null): {
  isStoreLicensed: boolean;
  daysRemaining: number;
} {
  if (!store) {
    return { isStoreLicensed: false, daysRemaining: 0 };
  }
  const statusOk =
    store.license_status === 'trial' || store.license_status === 'active';
  const expiresMs = Date.parse(store.license_expires_at);
  if (Number.isNaN(expiresMs)) {
    return { isStoreLicensed: false, daysRemaining: 0 };
  }

  const diffMs = expiresMs - Date.now();
  const daysRemaining = diffMs > 0 ? Math.ceil(diffMs / 86_400_000) : 0;
  return {
    isStoreLicensed: statusOk && diffMs > 0,
    daysRemaining
  };
}

interface StoreProviderProps {
  children: React.ReactNode;
  supabaseClient?: SupabaseClient | null;
}

export function StoreProvider({ children, supabaseClient }: StoreProviderProps) {
  const client = useMemo(
    () => resolveSupabaseClient(supabaseClient),
    [supabaseClient]
  );

  const [user, setUser] = useState<AuthUser | null>(null);
  const [memberships, setMemberships] = useState<StoreMembership[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_STORE_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState<boolean>(false);
  const loadSeqRef = useRef<number>(0);

  const persistActiveStoreId = useCallback((storeId: string | null) => {
    setActiveStoreId(storeId);
    try {
      if (storeId) {
        localStorage.setItem(ACTIVE_STORE_STORAGE_KEY, storeId);
      } else {
        localStorage.removeItem(ACTIVE_STORE_STORAGE_KEY);
      }
    } catch {
      // ignore localStorage access issues
    }
  }, []);

  const loadMemberships = useCallback(
    async (authUser: AuthUser | null, allowRetry = true): Promise<void> => {
      const seq = ++loadSeqRef.current;

      if (!client || !authUser) {
        setMemberships([]);
        setIsSuperAdmin(false);
        setError(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        // Pastikan JWT session aktif & terpasang sebelum query ke tabel terlindungi RLS
        // agar request tidak pernah terkirim dengan role `anon`.
        let { data: sessionData } = await client.auth.getSession();
        let activeSession = sessionData?.session ?? null;

        if (
          !activeSession?.access_token ||
          (activeSession.expires_at && activeSession.expires_at * 1000 <= Date.now() + 5000)
        ) {
          const { data: refreshed, error: refreshErr } =
            await client.auth.refreshSession();
          if (refreshErr || !refreshed?.session?.access_token) {
            if (seq === loadSeqRef.current) {
              setUser(null);
              setMemberships([]);
              setIsSuperAdmin(false);
              persistActiveStoreId(null);
            }
            return;
          }
          activeSession = refreshed.session;
        }

        if (!activeSession?.access_token || activeSession.user.id !== authUser.id) {
          if (seq === loadSeqRef.current) {
            setMemberships([]);
            setIsSuperAdmin(false);
          }
          return;
        }

        // Cek apakah user adalah Super Admin (aman jika tabel 003 belum dijalankan)
        try {
          const { data: saRow, error: saErr } = await client
            .from('super_admins')
            .select('user_id')
            .eq('user_id', activeSession.user.id)
            .maybeSingle();
          if (seq === loadSeqRef.current) {
            setIsSuperAdmin(!saErr && Boolean(saRow?.user_id));
          }
        } catch {
          if (seq === loadSeqRef.current) {
            setIsSuperAdmin(false);
          }
        }

        // Query store_members & stores secara terpisah agar tidak gagal karena
        // nama foreign-key embed atau kolom opsional berbeda di DB live
        const { data: memberRows, error: memberErr } = await client
          .from('store_members')
          .select('id, store_id, user_id, full_name, role, is_active')
          .eq('user_id', activeSession.user.id)
          .eq('is_active', true);

        if (memberErr) {
          throw memberErr;
        }

        if (seq !== loadSeqRef.current) return;

        if (!memberRows || memberRows.length === 0) {
          setMemberships([]);
          persistActiveStoreId(null);
          return;
        }

        const storeIds = Array.from(
          new Set(memberRows.map((m) => String(m.store_id)).filter(Boolean))
        );

        const { data: storeRows, error: storeErr } = await client
          .from('stores')
          .select('*')
          .in('id', storeIds);

        if (storeErr) {
          throw storeErr;
        }

        if (seq !== loadSeqRef.current) return;

        const storeMap = new Map<string, StoreRecord>();
        for (const raw of storeRows ?? []) {
          const rec = raw as Record<string, unknown>;
          const sid = String(rec.id);
          storeMap.set(sid, {
            id: sid,
            name: String(rec.name || rec.store_name || 'Toko'),
            address: (rec.address as string | null | undefined) ?? null,
            phone: (rec.phone as string | null | undefined) ?? null,
            receipt_header: (rec.receipt_header as string | null | undefined) ?? null,
            receipt_footer: (rec.receipt_footer as string | null | undefined) ?? null,
            license_status: (rec.license_status as LicenseStatus) || 'trial',
            license_plan: (rec.license_plan as LicensePlan) || 'basic',
            license_expires_at: String(rec.license_expires_at || ''),
            max_cashiers: Number(rec.max_cashiers ?? 2),
            created_at: rec.created_at ? String(rec.created_at) : undefined
          });
        }

        const normalized: StoreMembership[] = memberRows
          .map((row: Record<string, unknown>) => {
            const sid = String(row.store_id);
            const store = storeMap.get(sid);
            if (!store) return null;
            return {
              id: String(row.id),
              store_id: sid,
              user_id: String(row.user_id),
              full_name: String(row.full_name || ''),
              role: (row.role as StoreRole) || 'cashier',
              is_active: Boolean(row.is_active),
              store
            };
          })
          .filter((item): item is StoreMembership => item !== null);

        setMemberships(normalized);

        if (normalized.length === 0) {
          setError(
            'Keanggotaan toko ditemukan, tetapi detail toko tidak dapat dibaca (periksa policy RLS SELECT pada tabel stores).'
          );
          persistActiveStoreId(null);
        } else {
          let storedId: string | null = null;
          try {
            storedId = localStorage.getItem(ACTIVE_STORE_STORAGE_KEY);
          } catch {
            storedId = null;
          }
          const matched = normalized.find((m) => m.store_id === storedId);
          persistActiveStoreId(matched ? matched.store_id : normalized[0].store_id);
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return;

        const pgErr = err as { code?: string; message?: string; hint?: string } | null;
        const isAnonPermDenied =
          pgErr?.code === '42501' &&
          (/to anon/i.test(String(pgErr?.hint || '')) ||
            /permission denied/i.test(String(pgErr?.message || '')));

        if (isAnonPermDenied && allowRetry) {
          const { data: refreshed, error: refreshErr } =
            await client.auth.refreshSession();
          if (!refreshErr && refreshed?.session?.user && refreshed.session.access_token) {
            setUser(refreshed.session.user);
            await loadMemberships(refreshed.session.user, false);
            return;
          }
        }

        if (isAnonPermDenied) {
          console.warn('StoreContext session expired or unauthenticated; clearing local auth state.');
          setError('Sesi login telah berakhir atau belum terautentikasi. Silakan masuk kembali.');
          setUser(null);
          setMemberships([]);
          setIsSuperAdmin(false);
          persistActiveStoreId(null);
          try {
            await client.auth.signOut({ scope: 'local' });
          } catch {
            // ignore signOut error
          }
          return;
        }

        const msg =
          pgErr && typeof pgErr === 'object' && 'message' in pgErr
            ? String(pgErr.message)
            : 'Gagal memuat daftar toko.';
        console.error('StoreContext loadMemberships error:', err);
        setError(msg);
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [client, persistActiveStoreId]
  );

  useEffect(() => {
    if (!client) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    client.auth.getSession().then(({ data }) => {
      if (!isMounted) return;
      const activeSession = data?.session ?? null;
      const authUser = activeSession?.access_token ? activeSession.user : null;
      setUser(authUser);
      void loadMemberships(authUser);
    });

    const {
      data: { subscription }
    } = client.auth.onAuthStateChange((_event, session) => {
      if (!isMounted) return;
      const nextUser = session?.access_token ? session.user : null;
      setUser(nextUser);
      void loadMemberships(nextUser);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [client, loadMemberships]);

  const switchStore = useCallback(
    (storeId: string) => {
      const target = memberships.find((m) => m.store_id === storeId);
      if (!target) return;
      persistActiveStoreId(target.store_id);
    },
    [memberships, persistActiveStoreId]
  );

  const refreshStores = useCallback(async () => {
    if (!client) return;
    const { data } = await client.auth.getSession();
    const activeSession = data?.session ?? null;
    const authUser = activeSession?.access_token ? activeSession.user : null;
    setUser(authUser);
    await loadMemberships(authUser);
  }, [client, loadMemberships]);

  const signInWithEmail = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!client) {
        return { ok: false, error: 'Koneksi Supabase belum terkonfigurasi.' };
      }
      const { data, error: signErr } = await client.auth.signInWithPassword({
        email: email.trim(),
        password
      });
      if (signErr) {
        return { ok: false, error: signErr.message };
      }
      if (data.user) {
        setUser(data.user);
        await loadMemberships(data.user);
      }
      return { ok: true };
    },
    [client, loadMemberships]
  );

  const signUpWithEmail = useCallback(
    async (
      email: string,
      password: string,
      fullName?: string
    ): Promise<{ ok: boolean; needsEmailConfirm?: boolean; error?: string }> => {
      if (!client) {
        return { ok: false, error: 'Koneksi Supabase belum terkonfigurasi.' };
      }
      const { data, error: signErr } = await client.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: (fullName || '').trim() || undefined
          }
        }
      });
      if (signErr) {
        return { ok: false, error: signErr.message };
      }
      if (data.user && data.session) {
        setUser(data.user);
        await loadMemberships(data.user);
        return { ok: true, needsEmailConfirm: false };
      }
      return { ok: true, needsEmailConfirm: true };
    },
    [client, loadMemberships]
  );

  const logout = useCallback(async () => {
    persistActiveStoreId(null);
    setMemberships([]);
    setIsSuperAdmin(false);
    setUser(null);
    if (client) {
      await client.auth.signOut();
    }
  }, [client, persistActiveStoreId]);

  const currentMember = useMemo(
    () => memberships.find((m) => m.store_id === activeStoreId) ?? null,
    [memberships, activeStoreId]
  );

  const currentStore = currentMember?.store ?? null;
  const userRole = currentMember?.role ?? null;
  const stores = useMemo(() => memberships.map((m) => m.store), [memberships]);

  const { isStoreLicensed, daysRemaining } = useMemo(
    () => computeLicenseInfo(currentStore),
    [currentStore]
  );

  const value: StoreContextValue = {
    supabase: client,
    user,
    loading,
    error,
    memberships,
    stores,
    activeStoreId,
    currentStore,
    currentMember,
    userRole,
    isSuperAdmin,
    isStoreLicensed,
    daysRemaining,
    switchStore,
    refreshStores,
    signInWithEmail,
    signUpWithEmail,
    logout
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore harus digunakan di dalam <StoreProvider>.');
  }
  return ctx;
}
