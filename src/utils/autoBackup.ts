import { BackupPayload } from '../types';

export type BackupPreset = '15m' | '30m' | '1h' | '6h' | '12h' | 'daily' | 'weekly' | 'custom';

export interface AutoBackupSettings {
  enabled: boolean;
  preset: BackupPreset;
  customIntervalMinutes: number;
  dailyTime: string; // "HH:mm"
  weeklyDay: number; // 0 = Minggu ... 6 = Sabtu
  maxSnapshots: number;
  autoDownloadJson: boolean;
  lastBackupAt: string | null;
  lastBackupStatus: 'idle' | 'ok' | 'error';
  lastBackupError?: string;
}

export interface AutoBackupSnapshotMeta {
  id: string;
  storeKey: string;
  createdAt: string;
  reason: 'auto' | 'manual' | 'pre-restore';
  storeName: string;
  productCount: number;
  transactionCount: number;
  purchaseCount: number;
  stockOutCount: number;
  expenseCount: number;
  sizeBytes: number;
}

export interface AutoBackupSnapshotRecord extends AutoBackupSnapshotMeta {
  payload: BackupPayload;
}

export const BACKUP_PRESET_OPTIONS: {
  id: BackupPreset;
  label: string;
  shortLabel: string;
  intervalMinutes?: number;
}[] = [
  { id: '15m', label: 'Setiap 15 Menit', shortLabel: '15 Menit', intervalMinutes: 15 },
  { id: '30m', label: 'Setiap 30 Menit', shortLabel: '30 Menit', intervalMinutes: 30 },
  { id: '1h', label: 'Setiap 1 Jam', shortLabel: '1 Jam', intervalMinutes: 60 },
  { id: '6h', label: 'Setiap 6 Jam', shortLabel: '6 Jam', intervalMinutes: 360 },
  { id: '12h', label: 'Setiap 12 Jam', shortLabel: '12 Jam', intervalMinutes: 720 },
  { id: 'daily', label: 'Harian (Pilih Jam)', shortLabel: 'Harian' },
  { id: 'weekly', label: 'Mingguan (Pilih Hari & Jam)', shortLabel: 'Mingguan' },
  { id: 'custom', label: 'Kustom (Menit/Jam)', shortLabel: 'Kustom' }
];

export const WEEKLY_DAY_LABELS = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu'
];

export const DEFAULT_AUTO_BACKUP_SETTINGS: AutoBackupSettings = {
  enabled: true,
  preset: 'daily',
  customIntervalMinutes: 180,
  dailyTime: '22:00',
  weeklyDay: 0,
  maxSnapshots: 10,
  autoDownloadJson: false,
  lastBackupAt: null,
  lastBackupStatus: 'idle'
};

const SETTINGS_KEY_PREFIX = 'pos_auto_backup_settings_v1:';
const IDB_NAME = 'alqassam_pos_auto_backups';
const IDB_VERSION = 1;
const IDB_STORE = 'snapshots';

function sanitizeStoreKey(storeId?: string | null): string {
  const clean = (storeId || '').trim();
  return clean || 'local';
}

export function getAutoBackupSettings(storeId?: string | null): AutoBackupSettings {
  const key = SETTINGS_KEY_PREFIX + sanitizeStoreKey(storeId);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { ...DEFAULT_AUTO_BACKUP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AutoBackupSettings>;
    return {
      ...DEFAULT_AUTO_BACKUP_SETTINGS,
      ...parsed,
      customIntervalMinutes: Math.max(
        5,
        Math.min(10080, Number(parsed.customIntervalMinutes) || DEFAULT_AUTO_BACKUP_SETTINGS.customIntervalMinutes)
      ),
      maxSnapshots: Math.max(
        1,
        Math.min(50, Number(parsed.maxSnapshots) || DEFAULT_AUTO_BACKUP_SETTINGS.maxSnapshots)
      ),
      weeklyDay: Math.max(0, Math.min(6, Number(parsed.weeklyDay ?? 0)))
    };
  } catch {
    return { ...DEFAULT_AUTO_BACKUP_SETTINGS };
  }
}

export function saveAutoBackupSettings(
  storeId: string | null | undefined,
  settings: AutoBackupSettings
): AutoBackupSettings {
  const normalized: AutoBackupSettings = {
    ...settings,
    customIntervalMinutes: Math.max(5, Math.min(10080, Math.round(settings.customIntervalMinutes || 180))),
    maxSnapshots: Math.max(1, Math.min(50, Math.round(settings.maxSnapshots || 10))),
    weeklyDay: Math.max(0, Math.min(6, Math.round(settings.weeklyDay ?? 0))),
    dailyTime: /^\d{2}:\d{2}$/.test(settings.dailyTime) ? settings.dailyTime : '22:00'
  };
  try {
    localStorage.setItem(SETTINGS_KEY_PREFIX + sanitizeStoreKey(storeId), JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors for settings
  }
  return normalized;
}

function parseTimeParts(timeStr: string): { hours: number; minutes: number } {
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr || '');
  if (!match) return { hours: 22, minutes: 0 };
  const hours = Math.max(0, Math.min(23, Number(match[1])));
  const minutes = Math.max(0, Math.min(59, Number(match[2])));
  return { hours, minutes };
}

export function getIntervalMinutesForPreset(settings: AutoBackupSettings): number | null {
  if (settings.preset === 'custom') return Math.max(5, Math.min(10080, settings.customIntervalMinutes || 180));
  const found = BACKUP_PRESET_OPTIONS.find((p) => p.id === settings.preset);
  return found?.intervalMinutes ?? null;
}

/**
 * Returns the timestamp of the next scheduled automatic backup.
 */
export function computeNextBackupTime(settings: AutoBackupSettings, nowMs = Date.now()): Date | null {
  if (!settings.enabled) return null;

  const lastMs = settings.lastBackupAt ? new Date(settings.lastBackupAt).getTime() : NaN;
  const hasValidLast = Number.isFinite(lastMs);
  const intervalMins = getIntervalMinutesForPreset(settings);

  if (intervalMins !== null) {
    if (!hasValidLast) return new Date(nowMs);
    return new Date(lastMs + intervalMins * 60_000);
  }

  const { hours, minutes } = parseTimeParts(settings.dailyTime);

  if (settings.preset === 'daily') {
    if (!hasValidLast) {
      const todaySlot = new Date(nowMs);
      todaySlot.setHours(hours, minutes, 0, 0);
      return todaySlot;
    }
    const next = new Date(lastMs);
    next.setHours(hours, minutes, 0, 0);
    if (next.getTime() <= lastMs) {
      next.setDate(next.getDate() + 1);
    }
    return next;
  }

  // weekly
  const targetDay = Math.max(0, Math.min(6, settings.weeklyDay ?? 0));
  if (!hasValidLast) {
    const today = new Date(nowMs);
    today.setHours(hours, minutes, 0, 0);
    const diff = (targetDay - today.getDay() + 7) % 7;
    today.setDate(today.getDate() + diff);
    if (diff === 0 && today.getTime() > nowMs) return today;
    if (diff > 0) {
      // Allow immediate catch-up only when never backed up? Start with next scheduled slot minus 7d
      // so user isn't surprised on first enable, unless they click "Backup Sekarang".
      return today;
    }
    return today;
  }

  const next = new Date(lastMs);
  next.setHours(hours, minutes, 0, 0);
  let daysAhead = (targetDay - next.getDay() + 7) % 7;
  if (daysAhead === 0 && next.getTime() <= lastMs) {
    daysAhead = 7;
  }
  next.setDate(next.getDate() + daysAhead);
  return next;
}

export function isAutoBackupDue(settings: AutoBackupSettings, nowMs = Date.now()): boolean {
  if (!settings.enabled) return false;
  const next = computeNextBackupTime(settings, nowMs);
  if (!next) return false;
  return nowMs >= next.getTime();
}

export function formatPresetSummary(settings: AutoBackupSettings): string {
  if (!settings.enabled) return 'Nonaktif';
  if (settings.preset === 'daily') return `Setiap hari pukul ${settings.dailyTime}`;
  if (settings.preset === 'weekly') {
    const dayName = WEEKLY_DAY_LABELS[settings.weeklyDay] || 'Minggu';
    return `Setiap ${dayName} pukul ${settings.dailyTime}`;
  }
  if (settings.preset === 'custom') {
    const mins = Math.max(5, settings.customIntervalMinutes);
    if (mins % 60 === 0) return `Setiap ${mins / 60} jam`;
    return `Setiap ${mins} menit`;
  }
  const opt = BACKUP_PRESET_OPTIONS.find((p) => p.id === settings.preset);
  return opt?.label || 'Harian';
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------------------------------------------------------------------------
// IndexedDB Storage Layer (per-store rotating snapshots)
// ---------------------------------------------------------------------------

function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        const store = db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        store.createIndex('storeKey', 'storeKey', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka penyimpanan backup.'));
  });
}

function toMeta(record: AutoBackupSnapshotRecord): AutoBackupSnapshotMeta {
  return {
    id: record.id,
    storeKey: record.storeKey,
    createdAt: record.createdAt,
    reason: record.reason,
    storeName: record.storeName,
    productCount: record.productCount,
    transactionCount: record.transactionCount,
    purchaseCount: record.purchaseCount,
    stockOutCount: record.stockOutCount,
    expenseCount: record.expenseCount,
    sizeBytes: record.sizeBytes
  };
}

export async function listAutoBackupSnapshots(
  storeId?: string | null
): Promise<AutoBackupSnapshotMeta[]> {
  const storeKey = sanitizeStoreKey(storeId);
  try {
    const db = await openBackupDb();
    return await new Promise<AutoBackupSnapshotMeta[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const idx = tx.objectStore(IDB_STORE).index('storeKey');
      const req = idx.getAll(IDBKeyRange.only(storeKey));
      req.onsuccess = () => {
        const rows = (req.result as AutoBackupSnapshotRecord[]) || [];
        rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        resolve(rows.map(toMeta));
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function getAutoBackupSnapshotById(
  id: string
): Promise<AutoBackupSnapshotRecord | null> {
  try {
    const db = await openBackupDb();
    return await new Promise<AutoBackupSnapshotRecord | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve((req.result as AutoBackupSnapshotRecord) || null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function deleteAutoBackupSnapshot(id: string): Promise<boolean> {
  try {
    const db = await openBackupDb();
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const req = tx.objectStore(IDB_STORE).delete(id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return false;
  }
}

export async function createAutoBackupSnapshot(
  storeId: string | null | undefined,
  payload: BackupPayload,
  reason: 'auto' | 'manual' | 'pre-restore',
  maxSnapshots = 10
): Promise<AutoBackupSnapshotRecord> {
  const storeKey = sanitizeStoreKey(storeId);
  const createdAt = new Date().toISOString();
  const serialized = JSON.stringify(payload);
  const sizeBytes =
    typeof Blob !== 'undefined' ? new Blob([serialized]).size : serialized.length;

  const record: AutoBackupSnapshotRecord = {
    id: `bk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    storeKey,
    createdAt,
    reason,
    storeName: payload.storeName || payload.branding?.storeName || 'Toko POS',
    productCount: payload.products?.length || 0,
    transactionCount: payload.transactions?.length || 0,
    purchaseCount: payload.purchases?.length || 0,
    stockOutCount: payload.stockOuts?.length || 0,
    expenseCount: payload.expenses?.length || 0,
    sizeBytes,
    payload: {
      ...payload,
      timestamp: createdAt
    }
  };

  const db = await openBackupDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const os = tx.objectStore(IDB_STORE);
    os.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Gagal menyimpan snapshot backup.'));
    };
  });

  // Prune older snapshots beyond maxSnapshots for this store
  const keepLimit = Math.max(1, Math.min(50, maxSnapshots));
  const all = await listAutoBackupSnapshots(storeKey);
  if (all.length > keepLimit) {
    const toRemove = all.slice(keepLimit);
    await Promise.all(toRemove.map((m) => deleteAutoBackupSnapshot(m.id)));
  }

  return record;
}

export function downloadSnapshotJson(record: AutoBackupSnapshotRecord): void {
  const safeName = (record.storeName || 'pos_cloud')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'pos_cloud';
  const dateStamp = new Date(record.createdAt)
    .toISOString()
    .replace(/[:T]/g, '-')
    .slice(0, 19);
  const fileName = `auto_backup_${safeName}_${dateStamp}.json`;
  const json = JSON.stringify(record.payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
