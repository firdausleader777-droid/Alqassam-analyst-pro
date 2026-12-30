import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  UserPlus,
  KeyRound,
  Power,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  X,
  Shield,
  CheckSquare,
  Square,
  Layers
} from 'lucide-react';
import { useStore, type StoreRole } from '../contexts/StoreContext';
import type { User, MenuPermissionItem } from '../types';
import {
  ALL_MENU_PERMISSIONS,
  CASHIER_DEFAULT_MENU_IDS
} from '../data/defaultData';
import {
  CASHIER_FORBIDDEN_MENUS,
  SAAS_AUTH_PASSWORD_MARKER,
  findStaffPermissionUser,
  resolveCashierPermissions
} from '../utils/staffPermissions';

interface MemberRow {
  id: string;
  store_id: string;
  user_id: string;
  full_name: string;
  role: StoreRole;
  is_active: boolean;
  created_at: string;
}

interface CashierManagementProps {
  users?: User[];
  onSaveUser?: (
    user: User
  ) => void | boolean | Promise<boolean | { ok: boolean; error?: string }>;
}

const ASSIGNABLE_CASHIER_MENUS = ALL_MENU_PERMISSIONS.filter(
  (m) => !CASHIER_FORBIDDEN_MENUS.includes(m.id)
);
const ASSIGNABLE_CASHIER_MENU_IDS = ASSIGNABLE_CASHIER_MENUS.map((m) => m.id);

export function CashierManagement({
  users = [],
  onSaveUser
}: CashierManagementProps) {
  const { supabase, user, currentStore, activeStoreId, userRole, isStoreLicensed } =
    useStore();

  const [members, setMembers] = useState<MemberRow[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Form tambah kasir
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newRole, setNewRole] = useState<'cashier' | 'admin'>('cashier');

  // State modal reset password
  const [resetTarget, setResetTarget] = useState<MemberRow | null>(null);
  const [newPassword, setNewPassword] = useState('');

  // State modal atur hak akses menu kasir
  const [permTarget, setPermTarget] = useState<MemberRow | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(
    CASHIER_DEFAULT_MENU_IDS
  );

  const isAuthorized = userRole === 'owner' || userRole === 'admin';

  const fetchMembers = useCallback(async () => {
    if (!supabase || !activeStoreId || !isAuthorized) return;
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const { data, error } = await supabase
        .from('store_members')
        .select('id, store_id, user_id, full_name, role, is_active, created_at')
        .eq('store_id', activeStoreId)
        .order('created_at', { ascending: true });

      if (error) throw new Error(error.message);
      setMembers((data ?? []) as MemberRow[]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memuat daftar kasir.'
      );
    } finally {
      setLoadingList(false);
    }
  }, [supabase, activeStoreId, isAuthorized]);

  useEffect(() => {
    void fetchMembers();
  }, [fetchMembers]);

  const invokeManageCashier = async (body: Record<string, unknown>) => {
    if (!supabase) throw new Error('Koneksi Supabase belum siap.');

    const { data, error } = await supabase.functions.invoke('manage-cashier', {
      body
    });

    if (error) {
      let detail = error.message;
      try {
        const ctx = (error as { context?: Response }).context;
        if (ctx) {
          const parsed = (await ctx.json()) as { error?: string };
          if (parsed?.error) detail = parsed.error;
        }
      } catch {
        // ignore JSON parse error
      }
      if (/failed to send a request to the edge function/i.test(detail)) {
        const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
        detail =
          `Tidak dapat terhubung ke layanan kelola kasir dari domain ${currentOrigin}. Pastikan origin tersebut terdaftar persis di secret ALLOWED_ORIGINS Supabase (tanpa / di akhir) dan fungsi manage-cashier sudah berstatus Active/Deployed.`;
      }
      throw new Error(detail);
    }

    if (data && data.success === false) {
      throw new Error(String(data.error || 'Operasi gagal diproses.'));
    }

    return data as { success: boolean; message?: string; member?: MemberRow };
  };

  if (!isAuthorized) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-slate-900 p-6 text-center">
        <ShieldAlert className="mx-auto mb-2 h-8 w-8 text-rose-400" />
        <h3 className="text-sm font-bold text-white">Akses Terbatas</h3>
        <p className="mt-1 text-xs text-slate-400">
          Halaman manajemen kasir hanya dapat diakses oleh Owner atau Admin toko.
        </p>
      </div>
    );
  }

  if (!currentStore || !activeStoreId) {
    return null;
  }

  const activeCount = members.filter((m) => m.is_active).length;
  const maxCashiers = currentStore.max_cashiers ?? 2;
  const isQuotaFull = activeCount >= maxCashiers;

  const handleCreateCashier = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (password.length < 6) {
      setErrorMsg('Password minimal 6 karakter.');
      return;
    }

    setBusyAction('create');
    try {
      const res = await invokeManageCashier({
        action: 'create_cashier',
        store_id: activeStoreId,
        email: email.trim(),
        password,
        full_name: fullName.trim(),
        role: newRole
      });

      setFullName('');
      setEmail('');
      setPassword('');
      setNewRole('cashier');
      setSuccessMsg(res.message || 'Akun kasir berhasil ditambahkan.');
      await fetchMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menambahkan kasir.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleStatus = async (member: MemberRow) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyAction(`toggle-${member.id}`);

    try {
      const res = await invokeManageCashier({
        action: 'toggle_status',
        store_id: activeStoreId,
        member_id: member.id,
        is_active: !member.is_active
      });
      setSuccessMsg(res.message || 'Status anggota diperbarui.');
      await fetchMembers();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengubah status kasir.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (newPassword.length < 6) {
      setErrorMsg('Password baru minimal 6 karakter.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyAction(`reset-${resetTarget.id}`);

    try {
      const res = await invokeManageCashier({
        action: 'reset_password',
        store_id: activeStoreId,
        target_user_id: resetTarget.user_id,
        new_password: newPassword
      });
      setSuccessMsg(res.message || 'Password berhasil direset.');
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mereset password.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const openPermModal = (member: MemberRow) => {
    const resolved = resolveCashierPermissions(users, {
      userId: member.user_id,
      fullName: member.full_name
    });
    setPermTarget(member);
    setSelectedPermissions(resolved);
    setErrorMsg(null);
  };

  const togglePerm = (menuId: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(menuId) ? prev.filter((id) => id !== menuId) : [...prev, menuId]
    );
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permTarget || !onSaveUser) return;

    const cleanPerms = selectedPermissions.filter((id) =>
      ASSIGNABLE_CASHIER_MENU_IDS.includes(id)
    );
    if (cleanPerms.length === 0) {
      setErrorMsg('Pilih minimal 1 menu yang diizinkan untuk kasir ini.');
      return;
    }

    setBusyAction(`perm-${permTarget.id}`);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const existingByUid = findStaffPermissionUser(users, {
        userId: permTarget.user_id
      });
      const payload: User = {
        username: existingByUid?.username || permTarget.user_id.toLowerCase(),
        password: existingByUid?.password || SAAS_AUTH_PASSWORD_MARKER,
        name: permTarget.full_name || existingByUid?.name || 'Kasir',
        role: 'kasir',
        permissions: cleanPerms
      };
      const result = await onSaveUser(payload);
      setPermTarget(null);
      const isFailed =
        result === false ||
        (typeof result === 'object' && result !== null && result.ok === false);
      const detailError =
        typeof result === 'object' && result !== null && result.error
          ? result.error
          : null;
      if (isFailed) {
        setErrorMsg(
          detailError
            ? `Hak akses "${permTarget.full_name}" gagal dikirim ke Cloud: ${detailError}`
            : `Hak akses "${permTarget.full_name}" tersimpan lokal, namun belum berhasil dikirim ke Cloud. Periksa koneksi lalu coba simpan ulang.`
        );
      } else {
        setSuccessMsg(
          `Hak akses menu untuk "${permTarget.full_name}" berhasil disimpan (${cleanPerms.length} menu aktif). Kasir akan langsung melihat menu terbaru.`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan hak akses menu.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Kuota Kasir */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Users className="h-5 w-5 text-amber-400" />
            Manajemen Kasir &amp; Staf — {currentStore.name}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Paket <span className="uppercase font-semibold text-slate-200">{currentStore.license_plan}</span> • Kuota akun aktif:{' '}
            <b className={isQuotaFull ? 'text-rose-400' : 'text-emerald-400'}>
              {activeCount} / {maxCashiers}
            </b>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="w-36 h-2 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all ${
                isQuotaFull ? 'bg-rose-500' : 'bg-emerald-500'
              }`}
              style={{
                width: `${Math.min(100, Math.round((activeCount / Math.max(1, maxCashiers)) * 100))}%`
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => void fetchMembers()}
            disabled={loadingList}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-750 px-3 py-1.5 text-xs font-semibold text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Form Tambah Kasir */}
      <form
        onSubmit={handleCreateCashier}
        className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-amber-400" />
            Tambah Akun Kasir Baru
          </h3>
          {isQuotaFull && (
            <span className="text-[11px] font-semibold text-rose-400">
              Kuota penuh — upgrade paket untuk tambah kasir
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input
            type="text"
            required
            placeholder="Nama Lengkap Kasir"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
          />
          <input
            type="email"
            required
            placeholder="Email Login (kasir@toko.com)"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={6}
            placeholder="Password (min. 6 karakter)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
          />
          <div className="flex gap-2">
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'cashier' | 'admin')}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
            >
              <option value="cashier">Kasir</option>
              {userRole === 'owner' && <option value="admin">Admin</option>}
            </select>
            <button
              type="submit"
              disabled={busyAction === 'create' || isQuotaFull || !isStoreLicensed}
              className="flex-1 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950 transition-all"
            >
              {busyAction === 'create' ? 'Menyimpan...' : 'Tambah'}
            </button>
          </div>
        </div>
      </form>

      {/* Daftar Anggota Toko */}
      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Nama</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Hak Akses Menu</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {members.map((m) => {
                const isSelf = m.user_id === user?.id;
                const lockedOwnerForAdmin =
                  m.role === 'owner' && userRole !== 'owner';
                const memberPerms =
                  m.role === 'cashier'
                    ? resolveCashierPermissions(users, {
                        userId: m.user_id,
                        fullName: m.full_name
                      })
                    : ASSIGNABLE_CASHIER_MENU_IDS;

                return (
                  <tr key={m.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-semibold text-white">
                      {m.full_name}
                      {isSelf && (
                        <span className="ml-2 text-[10px] font-medium text-amber-400">
                          (Anda)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 uppercase font-mono text-slate-300">
                      {m.role}
                    </td>
                    <td className="px-4 py-3">
                      {m.role === 'cashier' ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                          <Shield className="h-3 w-3" />
                          {memberPerms.length} menu
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-400">
                          Akses Penuh
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                          m.is_active
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-slate-700/50 text-slate-400'
                        }`}
                      >
                        {m.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {m.role === 'cashier' && onSaveUser && (
                          <button
                            type="button"
                            disabled={!isStoreLicensed || busyAction !== null}
                            onClick={() => openPermModal(m)}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 cursor-pointer"
                            title="Atur menu apa saja yang boleh dibuka kasir ini"
                          >
                            <Shield className="h-3 w-3" />
                            Akses Menu
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={
                            isSelf ||
                            lockedOwnerForAdmin ||
                            busyAction === `toggle-${m.id}`
                          }
                          onClick={() => void handleToggleStatus(m)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-750 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 cursor-pointer"
                        >
                          <Power className="h-3 w-3" />
                          {m.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>

                        <button
                          type="button"
                          disabled={lockedOwnerForAdmin || !isStoreLicensed}
                          onClick={() => {
                            setResetTarget(m);
                            setNewPassword('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-semibold text-amber-300 cursor-pointer"
                        >
                          <KeyRound className="h-3 w-3" />
                          Reset Password
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {members.length === 0 && !loadingList && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-slate-500"
                  >
                    Belum ada data anggota toko.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Reset Password */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-amber-400" />
                Reset Password: {resetTarget.full_name}
              </h4>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleResetPassword} className="space-y-3">
              <input
                type="password"
                required
                minLength={6}
                placeholder="Password baru (min. 6 karakter)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyAction === `reset-${resetTarget.id}`}
                  className="rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950"
                >
                  {busyAction === `reset-${resetTarget.id}`
                    ? 'Menyimpan...'
                    : 'Simpan Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Atur Hak Akses Menu Kasir */}
      {permTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 shrink-0">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Layers className="h-4 w-4 text-sky-400" />
                  Atur Hak Akses Menu — {permTarget.full_name}
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Pilih menu yang boleh dibuka kasir ini ({selectedPermissions.length} dari {ASSIGNABLE_CASHIER_MENU_IDS.length} menu aktif).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPermTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleSavePermissions}
              className="flex-1 overflow-y-auto pr-1 mt-3 space-y-3"
            >
              {/* Preset Cepat */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedPermissions([...ASSIGNABLE_CASHIER_MENU_IDS])}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-emerald-400 cursor-pointer"
                >
                  Semua
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPermissions([...CASHIER_DEFAULT_MENU_IDS])}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-sky-300 cursor-pointer"
                >
                  Kasir Standar
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPermissions([
                      'dashboard',
                      'pos',
                      'products',
                      'purchases',
                      'stock_out',
                      'suppliers'
                    ])
                  }
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-amber-300 cursor-pointer"
                >
                  Kasir + Stok
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPermissions([
                      'dashboard',
                      'pos',
                      'expenses',
                      'reports',
                      'modal'
                    ])
                  }
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-purple-300 cursor-pointer"
                >
                  Kasir + Laporan
                </button>
              </div>

              {(
                [
                  { key: 'operasional', title: '1. Operasional Toko' },
                  { key: 'manajemen', title: '2. Manajemen & Stok' },
                  { key: 'pengaturan', title: '3. Pengaturan Toko' }
                ] as { key: MenuPermissionItem['category']; title: string }[]
              ).map((cat) => {
                const items = ASSIGNABLE_CASHIER_MENUS.filter(
                  (m) => m.category === cat.key
                );
                if (items.length === 0) return null;
                return (
                  <div key={cat.key} className="space-y-1.5">
                    <div className="text-[11px] font-bold text-amber-400/90 uppercase tracking-wider">
                      {cat.title}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {items.map((menu) => {
                        const checked = selectedPermissions.includes(menu.id);
                        return (
                          <button
                            key={menu.id}
                            type="button"
                            onClick={() => togglePerm(menu.id)}
                            className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                              checked
                                ? 'bg-sky-500/10 border-sky-500/40 text-white'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                            }`}
                          >
                            <span className="mt-0.5 shrink-0">
                              {checked ? (
                                <CheckSquare className="h-4 w-4 text-sky-400" />
                              ) : (
                                <Square className="h-4 w-4 text-slate-600" />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-xs font-semibold leading-tight">
                                {menu.label}
                              </span>
                              <span className="block text-[10px] text-slate-400 mt-0.5 truncate">
                                {menu.description}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              <p className="text-[10.5px] text-slate-500 pt-1">
                Demi keamanan, menu <b>Pengguna &amp; Akses</b>, <b>Kasir &amp; Staf (SaaS)</b>, dan <b>Super Admin</b> tetap khusus untuk Owner/Admin.
              </p>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setPermTarget(null)}
                  className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyAction === `perm-${permTarget.id}` || selectedPermissions.length === 0}
                  className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
                >
                  {busyAction === `perm-${permTarget.id}`
                    ? 'Menyimpan...'
                    : 'Simpan Hak Akses'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
