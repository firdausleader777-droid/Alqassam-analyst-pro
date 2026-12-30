import { User } from '../types';
import { CASHIER_DEFAULT_MENU_IDS } from '../data/defaultData';

export const SAAS_AUTH_PASSWORD_MARKER = 'SAAS_AUTH_MANAGED';

/**
 * Menu sensitif yang tetap tidak boleh diakses oleh role database `cashier`
 * untuk mencegah eskalasi hak akses (privilege escalation).
 */
export const CASHIER_FORBIDDEN_MENUS = ['users', 'cashiers', 'super_admin'];

export interface StaffIdentity {
  userId?: string | null;
  email?: string | null;
  fullName?: string | null;
}

/**
 * Mencari entri hak akses pada tabel `app_users` untuk akun staf SaaS.
 * Urutan prioritas:
 * 1. Exact match `user_id` (UUID Supabase Auth — paling stabil)
 * 2. Exact match `email` lengkap
 * 3. Exact match bagian awal email (sebelum `@`)
 * 4. Exact match `full_name` terhadap `u.name` atau `u.username`
 */
export function findStaffPermissionUser(
  users: User[],
  staff: StaffIdentity
): User | null {
  if (!users || users.length === 0) return null;

  const uid = (staff.userId || '').trim().toLowerCase();
  const email = (staff.email || '').trim().toLowerCase();
  const emailLocal = email.includes('@') ? email.split('@')[0].trim() : '';
  const fullName = (staff.fullName || '').trim().toLowerCase();

  if (uid) {
    const byId = users.find((u) => (u.username || '').trim().toLowerCase() === uid);
    if (byId) return byId;
  }

  if (email) {
    const byEmail = users.find(
      (u) => (u.username || '').trim().toLowerCase() === email
    );
    if (byEmail) return byEmail;
  }

  if (emailLocal && emailLocal.length >= 2) {
    const byLocal = users.find(
      (u) => (u.username || '').trim().toLowerCase() === emailLocal
    );
    if (byLocal) return byLocal;
  }

  if (fullName) {
    const byName = users.find(
      (u) => (u.name || '').trim().toLowerCase() === fullName
    );
    if (byName) return byName;

    const byUsername = users.find(
      (u) => (u.username || '').trim().toLowerCase() === fullName
    );
    if (byUsername) return byUsername;
  }

  return null;
}

/**
 * Mengembalikan daftar menu yang diizinkan untuk akun staf SaaS ber-role `cashier`.
 * Jika tidak ditemukan konfigurasi khusus, fallback ke default `['dashboard', 'pos']`.
 */
export function resolveCashierPermissions(
  users: User[],
  staff: StaffIdentity
): string[] {
  const matched = findStaffPermissionUser(users, staff);
  const rawPerms =
    matched?.permissions && matched.permissions.length > 0
      ? matched.permissions
      : CASHIER_DEFAULT_MENU_IDS;

  const safePerms = Array.from(
    new Set(rawPerms.filter((id) => !CASHIER_FORBIDDEN_MENUS.includes(id)))
  );

  return safePerms.length > 0 ? safePerms : [...CASHIER_DEFAULT_MENU_IDS];
}
