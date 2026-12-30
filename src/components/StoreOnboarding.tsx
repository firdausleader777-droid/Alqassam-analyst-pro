import React, { useEffect, useState } from 'react';
import {
  Store,
  Plus,
  Building2,
  CheckCircle2,
  AlertCircle,
  LogOut,
  Trash2,
  X,
  ShieldCheck
} from 'lucide-react';
import { useStore } from '../contexts/StoreContext';

interface StoreOnboardingProps {
  mode?: 'auto' | 'create' | 'switcher';
  onStoreCreated?: (storeId: string) => void;
}

export function StoreOnboarding({
  mode = 'auto',
  onStoreCreated
}: StoreOnboardingProps) {
  const {
    supabase,
    user,
    memberships,
    activeStoreId,
    switchStore,
    refreshStores,
    error: storeError,
    logout
  } = useStore();

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [storeName, setStoreName] = useState('');
  const [address, setAddress] = useState('');
  const [ownerName, setOwnerName] = useState(
    () => (user?.user_metadata?.full_name as string | undefined) || ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // State hapus toko cabang (khusus owner dengan >= 2 cabang)
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string>('');
  const [confirmDeleteName, setConfirmDeleteName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [branchToast, setBranchToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!branchToast) return;
    const t = window.setTimeout(() => setBranchToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [branchToast]);

  const ownerMemberships = memberships.filter((m) => m.role === 'owner');
  const canDeleteBranch = ownerMemberships.length > 1;
  const deleteTarget =
    ownerMemberships.find((m) => m.store_id === deleteTargetId) ??
    ownerMemberships[0] ??
    null;

  const mustOnboard = memberships.length === 0;
  const shouldShowForm = mode === 'create' || mustOnboard || showCreateForm;

  const openDeleteBranchModal = () => {
    const ownedActive = ownerMemberships.find((m) => m.store_id === activeStoreId);
    setDeleteTargetId(ownedActive ? ownedActive.store_id : ownerMemberships[0]?.store_id ?? '');
    setConfirmDeleteName('');
    setDeleteError(null);
    setShowDeleteModal(true);
  };

  const handleDeleteBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setDeleteError('Koneksi Supabase belum terkonfigurasi.');
      return;
    }
    if (!deleteTarget) {
      setDeleteError('Cabang yang akan dihapus tidak ditemukan.');
      return;
    }
    if (ownerMemberships.length <= 1) {
      setDeleteError('Minimal harus tersisa 1 toko utama. Cabang terakhir tidak dapat dihapus.');
      return;
    }

    const expectedName = deleteTarget.store.name.trim();
    if (confirmDeleteName.trim().toLowerCase() !== expectedName.toLowerCase()) {
      setDeleteError(`Ketik nama cabang "${expectedName}" secara persis untuk mengonfirmasi.`);
      return;
    }

    setDeleting(true);
    setDeleteError(null);

    try {
      const { data: deletedRows, error } = await supabase
        .from('stores')
        .delete()
        .eq('id', deleteTarget.store_id)
        .select('id');

      if (error) {
        throw new Error(error.message);
      }

      if (!deletedRows || deletedRows.length === 0) {
        throw new Error(
          'Cabang tidak dapat dihapus. Pastikan akun Anda berstatus Owner pada cabang ini.'
        );
      }

      // Jika cabang yang sedang aktif ikut dihapus, arahkan ke cabang tersisa terlebih dahulu
      if (deleteTarget.store_id === activeStoreId) {
        const fallback = memberships.find((m) => m.store_id !== deleteTarget.store_id);
        try {
          if (fallback) {
            localStorage.setItem('aq_active_store_id', fallback.store_id);
          } else {
            localStorage.removeItem('aq_active_store_id');
          }
        } catch {
          // ignore localStorage issues
        }
      }

      setShowDeleteModal(false);
      setConfirmDeleteName('');
      await refreshStores();
      setBranchToast({
        type: 'success',
        text: `Cabang "${expectedName}" berhasil dihapus permanen. Cabang utama & akun login Anda tetap aman.`
      });
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Gagal menghapus toko cabang.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setErrorMsg('Koneksi Supabase belum terkonfigurasi.');
      return;
    }

    const cleanStore = storeName.trim();
    const cleanOwner = ownerName.trim();
    const cleanAddress = address.trim();

    if (!cleanStore || !cleanOwner) {
      setErrorMsg('Nama toko dan nama pemilik wajib diisi.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const { data: newStoreId, error } = await supabase.rpc(
        'create_new_store_with_owner',
        {
          p_store_name: cleanStore,
          p_address: cleanAddress,
          p_owner_name: cleanOwner
        }
      );

      if (error) {
        throw new Error(error.message);
      }

      if (newStoreId) {
        try {
          localStorage.setItem('aq_active_store_id', String(newStoreId));
        } catch {
          // ignore
        }
      }

      await refreshStores();
      if (newStoreId) {
        switchStore(String(newStoreId));
        onStoreCreated?.(String(newStoreId));
      }

      setStoreName('');
      setAddress('');
      setShowCreateForm(false);
      setSuccessMsg(`Toko "${cleanStore}" berhasil dibuat (Trial 14 hari aktif).`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal membuat toko baru.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Mode dropdown pindah cabang (jika punya > 1 cabang)
  if (!shouldShowForm) {
    if (memberships.length <= 1 && mode === 'switcher') {
      return null;
    }

    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          {memberships.length > 1 && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5">
              <Building2 className="h-4 w-4 text-amber-400 shrink-0" />
              <label htmlFor="branch-switcher" className="sr-only">
                Pilih Cabang Toko
              </label>
              <select
                id="branch-switcher"
                value={activeStoreId ?? ''}
                onChange={(e) => switchStore(e.target.value)}
                className="bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
              >
                {memberships.map((m) => (
                  <option
                    key={m.store_id}
                    value={m.store_id}
                    className="bg-slate-900 text-white"
                  >
                    {m.store.name} ({m.role.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === 'auto' && (
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Cabang Baru
            </button>
          )}

          {canDeleteBranch && (
            <button
              type="button"
              onClick={openDeleteBranchModal}
              title="Hapus toko cabang yang tidak terpakai (minimal 1 toko utama tetap disimpan)"
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-950/35 hover:bg-rose-500/20 px-2.5 py-1.5 text-xs font-semibold text-rose-300 transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className={mode === 'switcher' ? '' : 'hidden lg:inline'}>
                Hapus Cabang
              </span>
            </button>
          )}
        </div>

        {/* Modal Konfirmasi Hapus Toko Cabang */}
        {showDeleteModal && deleteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-slate-900 p-5 shadow-2xl text-left">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                    <Trash2 className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      Hapus Toko Cabang
                    </h3>
                    <p className="text-[11px] text-rose-300">
                      Tindakan ini permanen dan tidak dapat dibatalkan.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mb-3.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-950/25 p-2.5 text-[11px] text-amber-200">
                <ShieldCheck className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                <span>
                  Hanya cabang yang dipilih beserta data operasionalnya yang dihapus. Toko lainnya, akun login Anda, dan pengaturan printer perangkat tetap aman.
                </span>
              </div>

              {deleteError && (
                <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 p-2.5 text-xs text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}

              <form onSubmit={handleDeleteBranch} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Pilih cabang yang ingin dihapus:
                  </label>
                  <select
                    value={deleteTarget.store_id}
                    onChange={(e) => {
                      setDeleteTargetId(e.target.value);
                      setConfirmDeleteName('');
                      setDeleteError(null);
                    }}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-white focus:border-rose-400 focus:outline-none"
                  >
                    {ownerMemberships.map((m) => (
                      <option key={m.store_id} value={m.store_id}>
                        {m.store.name}
                        {m.store_id === activeStoreId ? ' (Sedang aktif)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-slate-300">
                    Ketik nama cabang{' '}
                    <b className="text-white">{deleteTarget.store.name}</b> untuk
                    konfirmasi:
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder={deleteTarget.store.name}
                    value={confirmDeleteName}
                    onChange={(e) => setConfirmDeleteName(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-rose-400 focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowDeleteModal(false)}
                    disabled={deleting}
                    className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={
                      deleting ||
                      ownerMemberships.length <= 1 ||
                      confirmDeleteName.trim().toLowerCase() !==
                        deleteTarget.store.name.trim().toLowerCase()
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 px-4 py-2 text-xs font-bold text-white cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {deleting ? 'Menghapus...' : 'Hapus Cabang Permanen'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Notifikasi Toast Non-Blokir */}
        {branchToast && (
          <div className="fixed bottom-4 right-4 z-[60] max-w-sm rounded-xl border border-emerald-500/40 bg-slate-900 px-3.5 py-2.5 shadow-2xl flex items-start gap-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-400" />
            <span className="flex-1">{branchToast.text}</span>
            <button
              type="button"
              onClick={() => setBranchToast(null)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </>
    );
  }

  const formCard = (
    <div className="mx-auto w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
      <div className="flex items-start justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
            <Store className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              {mustOnboard ? 'Daftarkan Toko Pertama Anda' : 'Tambah Cabang Toko'}
            </h2>
            <p className="text-xs text-slate-400">
              Otomatis aktif paket Trial 14 hari (maks. 2 kasir).
            </p>
          </div>
        </div>

        {mustOnboard ? (
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Keluar
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowCreateForm(false)}
            className="text-xs text-slate-400 hover:text-white"
          >
            Batal
          </button>
        )}
      </div>

      {(errorMsg || storeError) && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg || storeError}</span>
        </div>
      )}

      {successMsg && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      <form onSubmit={handleCreateStore} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">
            Nama Toko / Cabang
          </label>
          <input
            type="text"
            required
            placeholder="Contoh: Toko Maju Jaya Cabang Pusat"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">
            Nama Pemilik (Owner)
          </label>
          <input
            type="text"
            required
            placeholder="Nama lengkap Anda"
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">
            Alamat Toko
          </label>
          <textarea
            rows={2}
            placeholder="Jl. Pemuda No. 88, Jakarta"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 py-2.5 text-sm font-bold text-slate-950 transition-all shadow-lg shadow-amber-500/20"
        >
          {submitting ? 'Membuat Toko...' : 'Buat Toko & Mulai Trial 14 Hari'}
        </button>
      </form>
    </div>
  );

  if (!mustOnboard && mode !== 'create') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
        {formCard}
      </div>
    );
  }

  return formCard;
}
