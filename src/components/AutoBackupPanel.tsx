import { useState, useEffect, useCallback } from 'react';
import { BackupPayload } from '../types';
import {
  AutoBackupSettings,
  AutoBackupSnapshotMeta,
  BACKUP_PRESET_OPTIONS,
  WEEKLY_DAY_LABELS,
  BackupPreset,
  computeNextBackupTime,
  formatBytesCompact,
  formatPresetSummary,
  getAutoBackupSnapshotById,
  deleteAutoBackupSnapshot,
  downloadSnapshotJson,
  listAutoBackupSnapshots
} from '../utils/autoBackup';
import {
  Clock,
  ShieldCheck,
  Download,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertOctagon,
  HardDrive,
  Play
} from 'lucide-react';

interface AutoBackupPanelProps {
  storeId?: string | null;
  settings: AutoBackupSettings;
  onChangeSettings: (next: AutoBackupSettings) => void;
  onRunBackupNow: (reason: 'manual') => Promise<void>;
  onRestoreBackup?: (backup: BackupPayload, mode: 'replace' | 'merge') => void;
  refreshToken?: number;
}

function formatDateTimeId(iso: string | Date | null): string {
  if (!iso) return 'Belum pernah';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function AutoBackupPanel({
  storeId,
  settings,
  onChangeSettings,
  onRunBackupNow,
  onRestoreBackup,
  refreshToken = 0
}: AutoBackupPanelProps) {
  const [snapshots, setSnapshots] = useState<AutoBackupSnapshotMeta[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [customUnit, setCustomUnit] = useState<'minutes' | 'hours'>(() =>
    settings.customIntervalMinutes >= 60 && settings.customIntervalMinutes % 60 === 0
      ? 'hours'
      : 'minutes'
  );
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [pendingRestoreId, setPendingRestoreId] = useState<string | null>(null);
  const [restoreMode, setRestoreMode] = useState<'replace' | 'merge'>('replace');

  const loadSnapshots = useCallback(async () => {
    setIsLoadingList(true);
    try {
      const list = await listAutoBackupSnapshots(storeId);
      setSnapshots(list);
    } finally {
      setIsLoadingList(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots, refreshToken]);

  const showNotice = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const handlePresetClick = (preset: BackupPreset) => {
    onChangeSettings({ ...settings, preset });
  };

  const handleCustomValueChange = (rawVal: string) => {
    const num = Math.max(1, Number(rawVal) || 1);
    const minutes = customUnit === 'hours' ? num * 60 : num;
    onChangeSettings({
      ...settings,
      preset: 'custom',
      customIntervalMinutes: Math.max(5, Math.min(10080, minutes))
    });
  };

  const handleCustomUnitChange = (unit: 'minutes' | 'hours') => {
    setCustomUnit(unit);
    if (unit === 'hours') {
      const hrs = Math.max(1, Math.round(settings.customIntervalMinutes / 60));
      onChangeSettings({
        ...settings,
        preset: 'custom',
        customIntervalMinutes: Math.min(10080, hrs * 60)
      });
    } else {
      onChangeSettings({
        ...settings,
        preset: 'custom',
        customIntervalMinutes: Math.max(5, Math.min(10080, settings.customIntervalMinutes))
      });
    }
  };

  const handleBackupNow = async () => {
    setIsRunning(true);
    setFeedback(null);
    try {
      await onRunBackupNow('manual');
      await loadSnapshots();
      showNotice('success', 'Snapshot backup otomatis berhasil dibuat dan disimpan.');
    } catch (err) {
      showNotice(
        'error',
        err instanceof Error ? err.message : 'Gagal membuat snapshot backup.'
      );
    } finally {
      setIsRunning(false);
    }
  };

  const handleDownloadSnapshot = async (id: string) => {
    const rec = await getAutoBackupSnapshotById(id);
    if (!rec) {
      showNotice('error', 'Snapshot tidak ditemukan di penyimpanan browser.');
      return;
    }
    downloadSnapshotJson(rec);
    showNotice('success', 'File cadangan (.json) berhasil diunduh.');
  };

  const handleConfirmDelete = async (id: string) => {
    const ok = await deleteAutoBackupSnapshot(id);
    setPendingDeleteId(null);
    if (ok) {
      await loadSnapshots();
      showNotice('success', 'Snapshot lama berhasil dihapus.');
    } else {
      showNotice('error', 'Gagal menghapus snapshot.');
    }
  };

  const handleConfirmRestore = async (id: string) => {
    if (!onRestoreBackup) return;
    const rec = await getAutoBackupSnapshotById(id);
    if (!rec) {
      setPendingRestoreId(null);
      showNotice('error', 'Data snapshot tidak dapat dibaca.');
      return;
    }
    onRestoreBackup(rec.payload, restoreMode);
    setPendingRestoreId(null);
    showNotice(
      'success',
      `Data toko dipulihkan dari snapshot (${formatDateTimeId(rec.createdAt)}).`
    );
  };

  const nextDue = computeNextBackupTime(settings);
  const customDisplayVal =
    customUnit === 'hours'
      ? Math.max(1, Math.round(settings.customIntervalMinutes / 60))
      : settings.customIntervalMinutes;

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-sm space-y-5">
      {/* Header + Master Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Clock className="h-5 w-5 text-emerald-400" />
            Backup Otomatis Terjadwal
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Menyimpan salinan cadangan toko secara otomatis di penyimpanan perangkat (IndexedDB) sesuai preset waktu yang Anda atur.
          </p>
        </div>

        <label className="inline-flex items-center gap-2.5 cursor-pointer select-none shrink-0">
          <span
            className={`text-xs font-semibold ${
              settings.enabled ? 'text-emerald-400' : 'text-slate-400'
            }`}
          >
            {settings.enabled ? 'Aktif' : 'Nonaktif'}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            onClick={() => onChangeSettings({ ...settings, enabled: !settings.enabled })}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
              settings.enabled ? 'bg-emerald-500' : 'bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                settings.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </label>
      </div>

      {/* Status Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="text-[11px] text-slate-400">Jadwal Aktif</div>
          <div className="font-bold text-white mt-0.5">{formatPresetSummary(settings)}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="text-[11px] text-slate-400">Backup Terakhir</div>
          <div className="font-bold text-emerald-400 mt-0.5 font-mono text-[11.5px]">
            {formatDateTimeId(settings.lastBackupAt)}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="text-[11px] text-slate-400">Jadwal Berikutnya</div>
          <div className="font-bold text-amber-300 mt-0.5 font-mono text-[11.5px]">
            {settings.enabled ? formatDateTimeId(nextDue) : 'Nonaktif'}
          </div>
        </div>
      </div>

      {/* Preset Selector */}
      <div className="space-y-3">
        <div className="text-xs font-semibold text-slate-300">Pilih Preset Waktu Backup</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {BACKUP_PRESET_OPTIONS.map((opt) => {
            const active = settings.preset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handlePresetClick(opt.id)}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer text-center ${
                  active
                    ? 'border-amber-400 bg-amber-400/15 text-amber-300 shadow-sm'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:text-white'
                }`}
              >
                {opt.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Contextual Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          {settings.preset === 'daily' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Jam Backup Harian
              </label>
              <input
                type="time"
                value={settings.dailyTime}
                onChange={(e) => onChangeSettings({ ...settings, dailyTime: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none font-mono"
              />
            </div>
          )}

          {settings.preset === 'weekly' && (
            <>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Hari Backup
                </label>
                <select
                  value={settings.weeklyDay}
                  onChange={(e) =>
                    onChangeSettings({ ...settings, weeklyDay: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                >
                  {WEEKLY_DAY_LABELS.map((name, idx) => (
                    <option key={name} value={idx}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Jam Backup
                </label>
                <input
                  type="time"
                  value={settings.dailyTime}
                  onChange={(e) => onChangeSettings({ ...settings, dailyTime: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none font-mono"
                />
              </div>
            </>
          )}

          {settings.preset === 'custom' && (
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Interval Kustom (minimal 5 menit, maks. 7 hari)
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={customUnit === 'minutes' ? 5 : 1}
                  max={customUnit === 'minutes' ? 10080 : 168}
                  value={customDisplayVal}
                  onChange={(e) => handleCustomValueChange(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none font-mono"
                />
                <select
                  value={customUnit}
                  onChange={(e) => handleCustomUnitChange(e.target.value as 'minutes' | 'hours')}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                >
                  <option value="minutes">Menit</option>
                  <option value="hours">Jam</option>
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Simpan Maksimal
            </label>
            <select
              value={settings.maxSnapshots}
              onChange={(e) =>
                onChangeSettings({ ...settings, maxSnapshots: Number(e.target.value) })
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
            >
              <option value={5}>5 snapshot terbaru</option>
              <option value={10}>10 snapshot terbaru</option>
              <option value={20}>20 snapshot terbaru</option>
              <option value={30}>30 snapshot terbaru</option>
            </select>
          </div>
        </div>

        {/* Auto-download checkbox + Backup Now button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={settings.autoDownloadJson}
              onChange={(e) =>
                onChangeSettings({ ...settings, autoDownloadJson: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-700 bg-slate-950 accent-emerald-500"
            />
            <span>Sekaligus unduh file .json otomatis saat jadwal backup berjalan</span>
          </label>

          <button
            type="button"
            disabled={isRunning}
            onClick={() => void handleBackupNow()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold px-4 py-2 text-xs transition-all active:scale-95 disabled:opacity-60 cursor-pointer shrink-0"
          >
            {isRunning ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>{isRunning ? 'Menyimpan...' : 'Backup Sekarang'}</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
              : 'border-rose-500/40 bg-rose-950/30 text-rose-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertOctagon className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {settings.lastBackupStatus === 'error' && settings.lastBackupError && (
        <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-950/20 text-xs text-rose-300 flex items-center gap-2">
          <AlertOctagon className="h-4 w-4 shrink-0" />
          <span>Backup otomatis terakhir gagal: {settings.lastBackupError}</span>
        </div>
      )}

      {/* Snapshot History List */}
      <div className="space-y-2.5 pt-1">
        <div className="flex items-center justify-between">
          <div className="text-xs font-bold text-white flex items-center gap-1.5">
            <HardDrive className="h-4 w-4 text-sky-400" />
            Riwayat Snapshot Tersimpan ({snapshots.length}/{settings.maxSnapshots})
          </div>
          <button
            type="button"
            onClick={() => void loadSnapshots()}
            className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${isLoadingList ? 'animate-spin' : ''}`} />
            Muat ulang
          </button>
        </div>

        {snapshots.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/50 py-6 text-center text-xs text-slate-500">
            Belum ada snapshot tersimpan. Klik <b>Backup Sekarang</b> atau tunggu jadwal otomatis berikutnya.
          </div>
        ) : (
          <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60 overflow-hidden">
            {snapshots.map((snap) => {
              const reasonLabel =
                snap.reason === 'auto'
                  ? 'Otomatis'
                  : snap.reason === 'pre-restore'
                  ? 'Pra-Restore'
                  : 'Manual';
              const reasonColor =
                snap.reason === 'auto'
                  ? 'text-emerald-400'
                  : snap.reason === 'pre-restore'
                  ? 'text-amber-300'
                  : 'text-sky-400';

              return (
                <div key={snap.id} className="p-3 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-white">
                          {formatDateTimeId(snap.createdAt)}
                        </span>
                        <span className={`text-[10.5px] font-semibold ${reasonColor}`}>
                          {reasonLabel}
                        </span>
                        <span className="text-[10.5px] text-slate-500 font-mono">
                          {formatBytesCompact(snap.sizeBytes)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {snap.productCount} produk · {snap.transactionCount} transaksi ·{' '}
                        {snap.purchaseCount} restok · {snap.expenseCount} biaya
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onRestoreBackup && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingRestoreId(pendingRestoreId === snap.id ? null : snap.id)
                          }
                          className="rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 cursor-pointer"
                        >
                          Pulihkan
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDownloadSnapshot(snap.id)}
                        className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-750 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                        title="Unduh file .json"
                      >
                        <Download className="h-3 w-3" />
                        .json
                      </button>
                      {pendingDeleteId === snap.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleConfirmDelete(snap.id)}
                            className="rounded-lg bg-rose-500 hover:bg-rose-400 px-2 py-1.5 text-[11px] font-bold text-white cursor-pointer"
                          >
                            Hapus
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteId(null)}
                            className="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-300 cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(snap.id)}
                          className="rounded-lg border border-slate-800 hover:border-rose-500/40 hover:bg-rose-950/30 p-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                          title="Hapus snapshot"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline Restore Confirm */}
                  {pendingRestoreId === snap.id && (
                    <div className="rounded-lg border border-sky-500/30 bg-sky-950/20 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-200">
                        <span className="inline-flex items-center gap-1 font-semibold text-sky-300">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          Mode pulih:
                        </span>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="radio"
                            name={`rm-${snap.id}`}
                            checked={restoreMode === 'replace'}
                            onChange={() => setRestoreMode('replace')}
                            className="accent-amber-400"
                          />
                          Ganti Penuh
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="radio"
                            name={`rm-${snap.id}`}
                            checked={restoreMode === 'merge'}
                            onChange={() => setRestoreMode('merge')}
                            className="accent-sky-400"
                          />
                          Gabungkan
                        </label>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPendingRestoreId(null)}
                          className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleConfirmRestore(snap.id)}
                          className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1 text-[11px] font-bold text-slate-950 cursor-pointer"
                        >
                          Konfirmasi Pulihkan
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
