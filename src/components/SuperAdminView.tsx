import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShieldAlert,
  Building2,
  RefreshCw,
  Search,
  CalendarPlus,
  Edit3,
  PauseCircle,
  PlayCircle,
  CheckCircle2,
  AlertCircle,
  X,
  Crown,
  Users,
  Clock,
  Trash2,
  ShieldCheck
} from 'lucide-react';
import {
  useStore,
  type LicensePlan,
  type LicenseStatus,
  computeLicenseInfo
} from '../contexts/StoreContext';

interface ManagedStoreRow {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  license_status: LicenseStatus;
  license_plan: LicensePlan;
  license_expires_at: string;
  max_cashiers: number;
  created_at?: string;
  total_members: number;
  active_members: number;
  owner_name: string;
  owner_email?: string | null;
  last_login_at?: string | null;
  is_super_admin_store?: boolean;
  can_delete_store?: boolean;
  product_count?: number;
  transaction_count?: number;
  last_transaction_at?: string | null;
}

function toLocalDateInput(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatActivityTime(iso?: string | null): string {
  if (!iso) return 'Belum tercatat';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'Belum tercatat';
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin < 1) return 'Baru saja';
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} hari lalu`;
  return new Date(ms).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

export function SuperAdminView() {
  const { supabase, isSuperAdmin, refreshStores } = useStore();

  const [stores, setStores] = useState<ManagedStoreRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LicenseStatus>('all');

  // Edit modal state
  const [editingStore, setEditingStore] = useState<ManagedStoreRow | null>(null);
  const [editStatus, setEditStatus] = useState<LicenseStatus>('active');
  const [editPlan, setEditPlan] = useState<LicensePlan>('basic');
  const [editMaxCashiers, setEditMaxCashiers] = useState<number>(2);
  const [editExpiryDate, setEditExpiryDate] = useState<string>('');

  // Delete confirmation modal state
  const [deletingStore, setDeletingStore] = useState<ManagedStoreRow | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState('');
  const [deleteAuthUsers, setDeleteAuthUsers] = useState(true);

  const invokeManageLicense = useCallback(
    async (body: Record<string, unknown>) => {
      if (!supabase) {
        throw new Error('Koneksi Supabase belum siap.');
      }
      const { data, error } = await supabase.functions.invoke('manage-license', {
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
          // ignore JSON parse failure
        }
        if (/failed to send a request to the edge function/i.test(detail)) {
          const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
          detail =
            `Tidak dapat terhubung ke layanan lisensi dari domain ${currentOrigin}. Pastikan origin tersebut terdaftar persis di secret ALLOWED_ORIGINS Supabase (tanpa / di akhir) dan fungsi manage-license sudah berstatus Active/Deployed.`;
        }
        throw new Error(detail);
      }
      if (data && data.success === false) {
        throw new Error(String(data.error || 'Permintaan gagal diproses.'));
      }
      return data as {
        success: boolean;
        message?: string;
        stores?: ManagedStoreRow[];
      };
    },
    [supabase]
  );

  const loadStores = useCallback(async () => {
    if (!supabase || !isSuperAdmin) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await invokeManageLicense({ action: 'list_stores' });
      setStores(res.stores ?? []);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memuat daftar toko.'
      );
    } finally {
      setLoading(false);
    }
  }, [supabase, isSuperAdmin, invokeManageLicense]);

  useEffect(() => {
    void loadStores();
  }, [loadStores]);

  const stats = useMemo(() => {
    let active = 0;
    let trial = 0;
    let blocked = 0;
    let expiringSoon = 0;
    for (const s of stores) {
      const info = computeLicenseInfo(s);
      if (!info.isStoreLicensed) {
        blocked += 1;
      } else if (s.license_status === 'trial') {
        trial += 1;
      } else {
        active += 1;
      }
      if (info.isStoreLicensed && info.daysRemaining <= 5) {
        expiringSoon += 1;
      }
    }
    return {
      total: stores.length,
      active,
      trial,
      blocked,
      expiringSoon
    };
  }, [stores]);

  const filteredStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stores.filter((s) => {
      const matchStatus =
        statusFilter === 'all' || s.license_status === statusFilter;
      if (!matchStatus) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.owner_name.toLowerCase().includes(q) ||
        (s.owner_email || '').toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q)
      );
    });
  }, [stores, searchQuery, statusFilter]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-rose-500/30 bg-slate-900 p-8 text-center">
        <ShieldAlert className="mx-auto mb-3 h-9 w-9 text-rose-400" />
        <h3 className="text-base font-bold text-white">Akses Khusus Super Admin</h3>
        <p className="mt-1 text-xs text-slate-400">
          Panel manajemen lisensi lintas toko hanya dapat diakses oleh akun Super Admin platform.
        </p>
      </div>
    );
  }

  const handleExtend = async (store: ManagedStoreRow, days: number) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyId(`${store.id}-ext-${days}`);
    try {
      const res = await invokeManageLicense({
        action: 'extend_license',
        store_id: store.id,
        days
      });
      setSuccessMsg(res.message || `Masa aktif "${store.name}" diperpanjang +${days} hari.`);
      await loadStores();
      await refreshStores();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memperpanjang lisensi.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickStatus = async (store: ManagedStoreRow, status: LicenseStatus) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyId(`${store.id}-status-${status}`);
    try {
      const res = await invokeManageLicense({
        action: 'update_license',
        store_id: store.id,
        license_status: status
      });
      setSuccessMsg(res.message || `Status toko "${store.name}" diubah ke ${status}.`);
      await loadStores();
      await refreshStores();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengubah status lisensi.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const openEditModal = (store: ManagedStoreRow) => {
    setEditingStore(store);
    setEditStatus(store.license_status);
    setEditPlan(store.license_plan);
    setEditMaxCashiers(store.max_cashiers || 2);
    setEditExpiryDate(toLocalDateInput(store.license_expires_at));
    setErrorMsg(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStore) return;
    setBusyId(`${editingStore.id}-save`);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const expiryIso = editExpiryDate
        ? new Date(`${editExpiryDate}T23:59:59`).toISOString()
        : undefined;

      const res = await invokeManageLicense({
        action: 'update_license',
        store_id: editingStore.id,
        license_status: editStatus,
        license_plan: editPlan,
        max_cashiers: Number(editMaxCashiers),
        ...(expiryIso ? { license_expires_at: expiryIso } : {})
      });
      setSuccessMsg(res.message || 'Lisensi toko berhasil diperbarui.');
      setEditingStore(null);
      await loadStores();
      await refreshStores();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menyimpan perubahan lisensi.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const openDeleteModal = (store: ManagedStoreRow) => {
    setDeletingStore(store);
    setConfirmDeleteName('');
    setDeleteAuthUsers(!store.is_super_admin_store);
    setErrorMsg(null);
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingStore) return;
    if (confirmDeleteName.trim().toLowerCase() !== deletingStore.name.trim().toLowerCase()) {
      setErrorMsg(`Ketik nama toko "${deletingStore.name}" secara persis untuk mengonfirmasi.`);
      return;
    }

    setBusyId(`${deletingStore.id}-delete`);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await invokeManageLicense({
        action: 'delete_store',
        store_id: deletingStore.id,
        confirm_name: confirmDeleteName.trim(),
        delete_auth_users: deleteAuthUsers
      });
      setSuccessMsg(res.message || `Toko "${deletingStore.name}" berhasil dihapus.`);
      setDeletingStore(null);
      setConfirmDeleteName('');
      await loadStores();
      await refreshStores();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus toko & pengguna.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-slate-900 p-5">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Crown className="h-5 w-5 text-amber-400" />
            Panel Super Admin — Manajemen Lisensi Toko
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Pantau semua toko terdaftar, email owner, aktivitas login terakhir, jumlah produk/transaksi, kuota kasir, dan masa aktif lisensi.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStores()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-750 px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Muat Ulang
        </button>
      </div>

      {/* Ringkasan KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Building2 className="h-4 w-4 text-sky-400" />
            <span>Total Toko</span>
          </div>
          <div className="mt-1.5 text-2xl font-black text-white tabular-nums">
            {stats.total}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <span>Berlangganan Aktif</span>
          </div>
          <div className="mt-1.5 text-2xl font-black text-emerald-400 tabular-nums">
            {stats.active}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Clock className="h-4 w-4 text-amber-400" />
            <span>Trial / Hampir Habis</span>
          </div>
          <div className="mt-1.5 text-2xl font-black text-amber-400 tabular-nums">
            {stats.trial}
            <span className="ml-1.5 text-xs font-semibold text-slate-400">
              ({stats.expiringSoon} ≤ 5 hr)
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <PauseCircle className="h-4 w-4 text-rose-400" />
            <span>Expired / Suspended</span>
          </div>
          <div className="mt-1.5 text-2xl font-black text-rose-400 tabular-nums">
            {stats.blocked}
          </div>
        </div>
      </div>

      {/* Feedback banners */}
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

      {/* Search & Filter */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <input
            type="text"
            placeholder="Cari nama toko, owner, atau ID toko..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'all' | LicenseStatus)
          }
          className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-white focus:border-amber-400 focus:outline-none"
        >
          <option value="all">Semua Status</option>
          <option value="active">Active</option>
          <option value="trial">Trial</option>
          <option value="expired">Expired</option>
          <option value="suspended">Suspended</option>
        </select>
      </div>

      {/* Tabel Daftar Toko */}
      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Toko &amp; Owner</th>
                <th className="px-3 py-3 font-semibold">Aktivitas &amp; Data</th>
                <th className="px-3 py-3 font-semibold">Paket</th>
                <th className="px-3 py-3 font-semibold">Status</th>
                <th className="px-3 py-3 font-semibold">Kasir</th>
                <th className="px-3 py-3 font-semibold">Masa Aktif</th>
                <th className="px-4 py-3 font-semibold text-right">Aksi Cepat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {filteredStores.map((store) => {
                const { isStoreLicensed, daysRemaining } = computeLicenseInfo(store);
                const expiryLabel = store.license_expires_at
                  ? new Date(store.license_expires_at).toLocaleDateString('id-ID', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric'
                    })
                  : '-';

                return (
                  <tr key={store.id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-bold text-white">{store.name}</div>
                      <div className="text-[11px] text-slate-400">
                        Owner: {store.owner_name}
                      </div>
                      {store.owner_email && (
                        <div className="text-[10.5px] text-sky-400">
                          {store.owner_email}
                        </div>
                      )}
                      <div className="font-mono text-[10px] text-slate-500 truncate max-w-[190px]">
                        {store.id}
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <div className="text-[11px] text-slate-200 tabular-nums">
                        {typeof store.product_count === 'number' ? store.product_count : '-'} produk
                        <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                        {typeof store.transaction_count === 'number' ? store.transaction_count : '-'} trx
                      </div>
                      <div className="text-[10.5px] text-slate-400 mt-0.5">
                        Login: {formatActivityTime(store.last_login_at)}
                      </div>
                      {store.last_transaction_at && (
                        <div className="text-[10px] text-emerald-400/90 mt-0.5">
                          Trx terakhir: {formatActivityTime(store.last_transaction_at)}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          store.license_plan === 'pro'
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            : 'bg-slate-700/60 text-slate-200'
                        }`}
                      >
                        {store.license_plan}
                      </span>
                    </td>

                    <td className="px-3 py-3">
                      <span
                        className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          !isStoreLicensed
                            ? 'bg-rose-500/15 text-rose-400'
                            : store.license_status === 'trial'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-400'
                        }`}
                      >
                        {store.license_status}
                      </span>
                    </td>

                    <td className="px-3 py-3">
                      <div className="inline-flex items-center gap-1 font-mono text-slate-200">
                        <Users className="h-3.5 w-3.5 text-slate-400" />
                        <span>
                          {store.active_members} / {store.max_cashiers}
                        </span>
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <div className="font-semibold text-white">{expiryLabel}</div>
                      <div
                        className={`text-[10px] font-semibold ${
                          !isStoreLicensed
                            ? 'text-rose-400'
                            : daysRemaining <= 5
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {isStoreLicensed
                          ? `Sisa ${daysRemaining} hari`
                          : 'Nonaktif / Habis'}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handleExtend(store, 30)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300"
                          title="Perpanjang 30 hari & aktifkan"
                        >
                          <CalendarPlus className="h-3 w-3" />
                          +30h
                        </button>

                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void handleExtend(store, 365)}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-bold text-sky-300"
                          title="Perpanjang 1 tahun & aktifkan"
                        >
                          +1thn
                        </button>

                        {store.license_status === 'suspended' ? (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleQuickStatus(store, 'active')}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-2 py-1.5 text-[11px] font-semibold text-emerald-300"
                            title="Aktifkan kembali toko"
                          >
                            <PlayCircle className="h-3 w-3" />
                            Aktifkan
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => void handleQuickStatus(store, 'suspended')}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 px-2 py-1.5 text-[11px] font-semibold text-rose-300"
                            title="Tangguhkan toko"
                          >
                            <PauseCircle className="h-3 w-3" />
                            Suspend
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => openEditModal(store)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-750 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200"
                          title="Edit detail paket & kuota kasir"
                        >
                          <Edit3 className="h-3 w-3" />
                          Edit
                        </button>

                        {store.is_super_admin_store && store.can_delete_store === false ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[10.5px] font-semibold text-amber-300"
                            title="Toko utama/terakhir milik akun Super Admin dilindungi dan tidak dapat dihapus"
                          >
                            <ShieldCheck className="h-3 w-3" />
                            Utama
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => openDeleteModal(store)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-950/40 hover:bg-rose-500/20 disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 cursor-pointer"
                            title={
                              store.is_super_admin_store
                                ? 'Hapus cabang toko ini (akun Super Admin & toko utama tetap aman)'
                                : 'Hapus permanen toko & pengguna'
                            }
                          >
                            <Trash2 className="h-3 w-3" />
                            Hapus
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredStores.length === 0 && !loading && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada toko yang cocok dengan filter pencarian.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Edit Detail Lisensi */}
      {editingStore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Edit Lisensi — {editingStore.name}
                </h3>
                <p className="font-mono text-[10px] text-slate-400">
                  {editingStore.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStore(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Status Lisensi
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as LicenseStatus)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                  >
                    <option value="trial">Trial</option>
                    <option value="active">Active</option>
                    <option value="expired">Expired</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Paket
                  </label>
                  <select
                    value={editPlan}
                    onChange={(e) => setEditPlan(e.target.value as LicensePlan)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                  >
                    <option value="basic">Basic</option>
                    <option value="pro">Pro</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Kuota Maks. Kasir
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    required
                    value={editMaxCashiers}
                    onChange={(e) => setEditMaxCashiers(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Berakhir Pada
                  </label>
                  <input
                    type="date"
                    required
                    value={editExpiryDate}
                    onChange={(e) => setEditExpiryDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingStore(null)}
                  className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busyId !== null}
                  className="rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950"
                >
                  {busyId ? 'Menyimpan...' : 'Simpan Lisensi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Toko & Pengguna */}
      {deletingStore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                  <Trash2 className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Hapus Permanen Toko &amp; Pengguna
                  </h3>
                  <p className="text-[11px] text-rose-300">
                    Tindakan ini tidak dapat dibatalkan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeletingStore(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/80 p-3 text-xs space-y-1">
              <div className="font-bold text-white">{deletingStore.name}</div>
              <div className="text-slate-400">
                Owner: <span className="text-slate-200">{deletingStore.owner_name}</span>
                {deletingStore.owner_email ? ` (${deletingStore.owner_email})` : ''}
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums">
                Data ikut terhapus:{' '}
                <span className="text-rose-300 font-semibold">
                  {typeof deletingStore.product_count === 'number' ? deletingStore.product_count : 0} produk
                </span>
                {' · '}
                <span className="text-rose-300 font-semibold">
                  {typeof deletingStore.transaction_count === 'number' ? deletingStore.transaction_count : 0} transaksi
                </span>
                {' · '}
                <span className="text-rose-300 font-semibold">
                  {deletingStore.total_members} anggota
                </span>
              </div>
            </div>

            {deletingStore.is_super_admin_store && (
              <div className="mb-3.5 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 p-2.5 text-[11px] text-amber-200">
                <ShieldCheck className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                <span>
                  Ini adalah <b>toko cabang</b> yang terhubung ke akun Super Admin. Akun login Super Admin dan toko utama lainnya akan <b>tetap aman &amp; tidak terhapus</b>.
                </span>
              </div>
            )}

            <form onSubmit={handleConfirmDelete} className="space-y-3.5">
              <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteAuthUsers}
                  onChange={(e) => setDeleteAuthUsers(e.target.checked)}
                  className="mt-0.5 rounded border-slate-600 bg-slate-950 text-rose-500 focus:ring-rose-500"
                />
                <span>
                  Hapus juga akun login (email) kasir/owner non-Super Admin yang tidak terhubung ke toko lain, agar email bisa didaftarkan ulang bila diperlukan.
                </span>
              </label>

              <div>
                <label className="mb-1 block text-xs text-slate-300">
                  Ketik nama toko <b className="text-white">{deletingStore.name}</b> untuk konfirmasi:
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder={deletingStore.name}
                  value={confirmDeleteName}
                  onChange={(e) => setConfirmDeleteName(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-rose-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeletingStore(null)}
                  className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={
                    busyId !== null ||
                    confirmDeleteName.trim().toLowerCase() !== deletingStore.name.trim().toLowerCase()
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 px-4 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {busyId === `${deletingStore.id}-delete` ? 'Menghapus...' : 'Hapus Permanen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
