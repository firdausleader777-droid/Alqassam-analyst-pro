import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

type ActionType = 'list_stores' | 'update_license' | 'extend_license' | 'delete_store';
type LicenseStatus = 'trial' | 'active' | 'expired' | 'suspended';
type LicensePlan = 'basic' | 'pro';

interface ManageLicensePayload {
  action: ActionType;
  // update_license / extend_license / delete_store
  store_id?: string;
  license_status?: LicenseStatus;
  license_plan?: LicensePlan;
  max_cashiers?: number;
  license_expires_at?: string;
  // extend_license
  days?: number;
  // delete_store
  confirm_name?: string;
  delete_auth_users?: boolean;
}

const ALLOWED_STATUSES: LicenseStatus[] = ['trial', 'active', 'expired', 'suspended'];
const ALLOWED_PLANS: LicensePlan[] = ['basic', 'pro'];

function buildCorsHeaders(req: Request): Record<string, string> {
  const requestOrigin = (req.headers.get('Origin') ?? '').trim().replace(/\/+$/, '');
  const allowedOriginsEnv = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);

  let allowOrigin = 'null';
  if (allowedOriginsEnv.length > 0) {
    if (requestOrigin && allowedOriginsEnv.includes(requestOrigin.toLowerCase())) {
      allowOrigin = requestOrigin;
    }
  } else if (requestOrigin) {
    allowOrigin = requestOrigin;
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-retry-count',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8'
    }
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      405,
      { success: false, error: 'Method tidak diizinkan. Gunakan POST.' },
      corsHeaders
    );
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse(
        500,
        { success: false, error: 'Konfigurasi server Supabase belum lengkap.' },
        corsHeaders
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    });

    // 1. Verifikasi JWT pengguna yang memanggil
    const authHeader = req.headers.get('Authorization') ?? '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = bearerMatch?.[1]?.trim();

    if (!token) {
      return jsonResponse(
        401,
        { success: false, error: 'Token otentikasi tidak ditemukan.' },
        corsHeaders
      );
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return jsonResponse(
        401,
        { success: false, error: 'Sesi login tidak valid atau telah berakhir.' },
        corsHeaders
      );
    }

    // 2. Pastikan pemanggil terdaftar sebagai Super Admin di tabel `public.super_admins`
    const { data: adminRow, error: adminErr } = await supabaseAdmin
      .from('super_admins')
      .select('user_id')
      .eq('user_id', userData.user.id)
      .maybeSingle();

    if (adminErr) {
      console.error('Error checking super_admins:', adminErr.message);
      return jsonResponse(
        500,
        { success: false, error: 'Gagal memverifikasi hak akses Super Admin.' },
        corsHeaders
      );
    }

    if (!adminRow) {
      return jsonResponse(
        403,
        { success: false, error: 'Akses ditolak. Hanya Super Admin yang dapat mengelola lisensi toko.' },
        corsHeaders
      );
    }

    let body: ManageLicensePayload;
    try {
      body = (await req.json()) as ManageLicensePayload;
    } catch {
      return jsonResponse(
        400,
        { success: false, error: 'Format JSON request tidak valid.' },
        corsHeaders
      );
    }

    const action = body?.action;

    // ------------------------------------------------------------------
    // Aksi 1: list_stores
    // ------------------------------------------------------------------
    if (action === 'list_stores') {
      const { data: stores, error: storesErr } = await supabaseAdmin
        .from('stores')
        .select(
          'id, name, address, phone, license_status, license_plan, license_expires_at, max_cashiers, created_at, updated_at'
        )
        .order('created_at', { ascending: false });

      if (storesErr) {
        return jsonResponse(
          500,
          { success: false, error: `Gagal memuat daftar toko: ${storesErr.message}` },
          corsHeaders
        );
      }

      const { data: members, error: membersErr } = await supabaseAdmin
        .from('store_members')
        .select('store_id, user_id, full_name, role, is_active');

      if (membersErr) {
        return jsonResponse(
          500,
          { success: false, error: `Gagal memuat anggota toko: ${membersErr.message}` },
          corsHeaders
        );
      }

      // Ambil daftar Super Admin agar toko milik Super Admin ditandai terlindungi
      const superAdminIds = new Set<string>();
      try {
        const { data: saRows } = await supabaseAdmin
          .from('super_admins')
          .select('user_id');
        for (const r of saRows ?? []) {
          superAdminIds.add(String((r as Record<string, unknown>).user_id));
        }
      } catch (e) {
        console.warn('Warning: unable to list super_admins:', e);
      }

      // Ambil email & waktu login terakhir user (hanya untuk Super Admin)
      const authUserMap = new Map<
        string,
        { email: string; lastSignInAt: string | null }
      >();
      try {
        const { data: authList, error: authListErr } =
          await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
        if (!authListErr && authList?.users) {
          for (const u of authList.users) {
            authUserMap.set(String(u.id), {
              email: String(u.email || ''),
              lastSignInAt: u.last_sign_in_at || null
            });
          }
        }
      } catch (e) {
        console.warn('Warning: unable to list auth users:', e);
      }

      // Ambil agregat jumlah produk per store_id (tanpa detail privat)
      const productCountMap = new Map<string, number>();
      try {
        const { data: prodRows, error: prodErr } = await supabaseAdmin
          .from('products')
          .select('store_id');
        if (!prodErr && prodRows) {
          for (const p of prodRows) {
            const sid = String((p as Record<string, unknown>).store_id || '');
            if (!sid) continue;
            productCountMap.set(sid, (productCountMap.get(sid) ?? 0) + 1);
          }
        }
      } catch (e) {
        console.warn('Warning: unable to aggregate products:', e);
      }

      // Ambil agregat jumlah transaksi & transaksi terakhir per store_id
      const trxStatsMap = new Map<string, { count: number; lastDate: string | null }>();
      try {
        const { data: trxRows, error: trxErr } = await supabaseAdmin
          .from('transactions')
          .select('store_id, date');
        if (!trxErr && trxRows) {
          for (const t of trxRows) {
            const row = t as Record<string, unknown>;
            const sid = String(row.store_id || '');
            if (!sid) continue;
            const prev = trxStatsMap.get(sid) ?? { count: 0, lastDate: null };
            prev.count += 1;
            const dStr = row.date ? String(row.date) : null;
            if (dStr && (!prev.lastDate || Date.parse(dStr) > Date.parse(prev.lastDate))) {
              prev.lastDate = dStr;
            }
            trxStatsMap.set(sid, prev);
          }
        }
      } catch (e) {
        console.warn('Warning: unable to aggregate transactions:', e);
      }

      const memberStats = new Map<
        string,
        {
          total: number;
          active: number;
          ownerName: string;
          ownerEmail: string | null;
          lastLoginAt: string | null;
          hasSuperAdmin: boolean;
          superAdminMemberIds: Set<string>;
        }
      >();
      // Lacak jumlah toko aktif yang dimiliki setiap Super Admin agar toko terakhir selalu terlindungi
      const superAdminActiveStoreIds = new Map<string, Set<string>>();

      for (const m of members ?? []) {
        const sid = String(m.store_id);
        const uid = String(m.user_id);
        const cur = memberStats.get(sid) ?? {
          total: 0,
          active: 0,
          ownerName: '-',
          ownerEmail: null,
          lastLoginAt: null,
          hasSuperAdmin: false,
          superAdminMemberIds: new Set<string>()
        };
        cur.total += 1;
        if (m.is_active) cur.active += 1;
        if (superAdminIds.has(uid)) {
          cur.hasSuperAdmin = true;
          cur.superAdminMemberIds.add(uid);
          if (m.is_active) {
            const set = superAdminActiveStoreIds.get(uid) ?? new Set<string>();
            set.add(sid);
            superAdminActiveStoreIds.set(uid, set);
          }
        }

        const authInfo = authUserMap.get(uid);
        if (m.role === 'owner' && cur.ownerName === '-') {
          cur.ownerName = String(m.full_name || 'Owner');
          cur.ownerEmail = authInfo?.email || null;
        }
        if (
          authInfo?.lastSignInAt &&
          (!cur.lastLoginAt ||
            Date.parse(authInfo.lastSignInAt) > Date.parse(cur.lastLoginAt))
        ) {
          cur.lastLoginAt = authInfo.lastSignInAt;
        }
        memberStats.set(sid, cur);
      }

      const enriched = (stores ?? []).map((s) => {
        const sid = String(s.id);
        const stats = memberStats.get(sid) ?? {
          total: 0,
          active: 0,
          ownerName: '-',
          ownerEmail: null,
          lastLoginAt: null,
          hasSuperAdmin: false,
          superAdminMemberIds: new Set<string>()
        };
        const isLastSuperAdminStore = Array.from(stats.superAdminMemberIds).some(
          (uid) => (superAdminActiveStoreIds.get(uid)?.size ?? 0) <= 1
        );
        const trx = trxStatsMap.get(sid) ?? { count: 0, lastDate: null };
        return {
          ...s,
          id: sid,
          total_members: stats.total,
          active_members: stats.active,
          owner_name: stats.ownerName,
          owner_email: stats.ownerEmail,
          last_login_at: stats.lastLoginAt,
          is_super_admin_store: stats.hasSuperAdmin,
          can_delete_store: !isLastSuperAdminStore,
          product_count: productCountMap.get(sid) ?? 0,
          transaction_count: trx.count,
          last_transaction_at: trx.lastDate
        };
      });

      return jsonResponse(
        200,
        { success: true, stores: enriched },
        corsHeaders
      );
    }

    // Validasi store_id untuk aksi mutasi
    const storeId = typeof body?.store_id === 'string' ? body.store_id.trim() : '';
    if (!storeId) {
      return jsonResponse(
        400,
        { success: false, error: 'store_id wajib diisi.' },
        corsHeaders
      );
    }

    const { data: targetStore, error: targetErr } = await supabaseAdmin
      .from('stores')
      .select('id, name, license_status, license_plan, license_expires_at, max_cashiers')
      .eq('id', storeId)
      .maybeSingle();

    if (targetErr) {
      return jsonResponse(
        500,
        { success: false, error: `Gagal memeriksa toko: ${targetErr.message}` },
        corsHeaders
      );
    }

    if (!targetStore) {
      return jsonResponse(
        404,
        { success: false, error: 'Toko tidak ditemukan.' },
        corsHeaders
      );
    }

    // ------------------------------------------------------------------
    // Aksi 2: extend_license (perpanjang +N hari dari max(sekarang, expired_at))
    // ------------------------------------------------------------------
    if (action === 'extend_license') {
      const daysNum = Number(body.days);
      if (!Number.isFinite(daysNum) || daysNum < 1 || daysNum > 3650) {
        return jsonResponse(
          400,
          { success: false, error: 'Jumlah hari perpanjangan harus antara 1 hingga 3650.' },
          corsHeaders
        );
      }

      const roundedDays = Math.floor(daysNum);
      const currentExpiryMs = Date.parse(String(targetStore.license_expires_at || ''));
      const baseMs =
        !Number.isNaN(currentExpiryMs) && currentExpiryMs > Date.now()
          ? currentExpiryMs
          : Date.now();
      const nextExpiryIso = new Date(baseMs + roundedDays * 86_400_000).toISOString();

      const updateFields: Record<string, unknown> = {
        license_status: 'active',
        license_expires_at: nextExpiryIso,
        updated_at: new Date().toISOString()
      };

      if (body.license_plan && ALLOWED_PLANS.includes(body.license_plan)) {
        updateFields.license_plan = body.license_plan;
      }

      if (body.max_cashiers !== undefined) {
        const mc = Number(body.max_cashiers);
        if (!Number.isFinite(mc) || mc < 1 || mc > 1000) {
          return jsonResponse(
            400,
            { success: false, error: 'Kuota kasir (max_cashiers) harus antara 1 hingga 1000.' },
            corsHeaders
          );
        }
        updateFields.max_cashiers = Math.floor(mc);
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('stores')
        .update(updateFields)
        .eq('id', storeId)
        .select('id, name, license_status, license_plan, license_expires_at, max_cashiers')
        .single();

      if (updErr) {
        return jsonResponse(
          500,
          { success: false, error: `Gagal memperpanjang lisensi: ${updErr.message}` },
          corsHeaders
        );
      }

      return jsonResponse(
        200,
        {
          success: true,
          message: `Lisensi "${updated.name}" berhasil diperpanjang +${roundedDays} hari.`,
          store: updated
        },
        corsHeaders
      );
    }

    // ------------------------------------------------------------------
    // Aksi 3: update_license (ubah status, paket, kuota kasir, tanggal berakhir)
    // ------------------------------------------------------------------
    if (action === 'update_license') {
      const updateFields: Record<string, unknown> = {
        updated_at: new Date().toISOString()
      };

      if (body.license_status !== undefined) {
        if (!ALLOWED_STATUSES.includes(body.license_status)) {
          return jsonResponse(
            400,
            { success: false, error: 'Status lisensi tidak valid (trial/active/expired/suspended).' },
            corsHeaders
          );
        }
        updateFields.license_status = body.license_status;
      }

      if (body.license_plan !== undefined) {
        if (!ALLOWED_PLANS.includes(body.license_plan)) {
          return jsonResponse(
            400,
            { success: false, error: 'Paket lisensi tidak valid (basic/pro).' },
            corsHeaders
          );
        }
        updateFields.license_plan = body.license_plan;
      }

      if (body.max_cashiers !== undefined) {
        const mc = Number(body.max_cashiers);
        if (!Number.isFinite(mc) || mc < 1 || mc > 1000) {
          return jsonResponse(
            400,
            { success: false, error: 'Kuota kasir (max_cashiers) harus antara 1 hingga 1000.' },
            corsHeaders
          );
        }
        updateFields.max_cashiers = Math.floor(mc);
      }

      if (body.license_expires_at !== undefined) {
        const parsedMs = Date.parse(String(body.license_expires_at));
        if (Number.isNaN(parsedMs)) {
          return jsonResponse(
            400,
            { success: false, error: 'Format tanggal berakhir lisensi tidak valid.' },
            corsHeaders
          );
        }
        updateFields.license_expires_at = new Date(parsedMs).toISOString();
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('stores')
        .update(updateFields)
        .eq('id', storeId)
        .select('id, name, license_status, license_plan, license_expires_at, max_cashiers')
        .single();

      if (updErr) {
        return jsonResponse(
          500,
          { success: false, error: `Gagal memperbarui lisensi: ${updErr.message}` },
          corsHeaders
        );
      }

      return jsonResponse(
        200,
        {
          success: true,
          message: `Lisensi toko "${updated.name}" berhasil diperbarui.`,
          store: updated
        },
        corsHeaders
      );
    }

    // ------------------------------------------------------------------
    // Aksi 4: delete_store (hapus toko & opsional akun login yatim)
    // ------------------------------------------------------------------
    if (action === 'delete_store') {
      const confirmName =
        typeof body.confirm_name === 'string' ? body.confirm_name.trim() : '';
      const expectedName = String(targetStore.name || '').trim();

      if (!confirmName || confirmName.toLowerCase() !== expectedName.toLowerCase()) {
        return jsonResponse(
          400,
          {
            success: false,
            error: `Konfirmasi nama toko tidak cocok. Ketik persis "${expectedName}" untuk menghapus.`
          },
          corsHeaders
        );
      }

      // Ambil seluruh anggota toko ini
      const { data: storeMembers, error: smErr } = await supabaseAdmin
        .from('store_members')
        .select('user_id')
        .eq('store_id', storeId);

      if (smErr) {
        return jsonResponse(
          500,
          { success: false, error: `Gagal memeriksa anggota toko: ${smErr.message}` },
          corsHeaders
        );
      }

      const memberUserIds = Array.from(
        new Set((storeMembers ?? []).map((m) => String(m.user_id)).filter(Boolean))
      );

      // Pencegahan darurat: blokir penghapusan toko milik Super Admin manapun
      const { data: superAdmins, error: saCheckErr } = await supabaseAdmin
        .from('super_admins')
        .select('user_id');

      if (saCheckErr) {
        return jsonResponse(
          500,
          { success: false, error: 'Gagal memverifikasi proteksi akun Super Admin.' },
          corsHeaders
        );
      }

      const superAdminSet = new Set(
        (superAdmins ?? []).map((r) => String((r as Record<string, unknown>).user_id))
      );

      const superAdminMembersInStore = memberUserIds.filter((uid) =>
        superAdminSet.has(uid)
      );

      for (const saUid of superAdminMembersInStore) {
        const { data: otherStores, error: otherErr } = await supabaseAdmin
          .from('store_members')
          .select('store_id')
          .eq('user_id', saUid)
          .eq('is_active', true)
          .neq('store_id', storeId);

        if (otherErr) {
          return jsonResponse(
            500,
            { success: false, error: 'Gagal memeriksa cabang lain milik Super Admin.' },
            corsHeaders
          );
        }

        const otherStoreIds = new Set(
          (otherStores ?? []).map((row) => String((row as Record<string, unknown>).store_id))
        );

        if (otherStoreIds.size === 0) {
          return jsonResponse(
            403,
            {
              success: false,
              error:
                'Aksi diblokir demi keamanan: toko utama/terakhir milik Super Admin tidak dapat dihapus. Pastikan akun Super Admin masih memiliki minimal 1 toko aktif lainnya.'
            },
            corsHeaders
          );
        }
      }

      // Hapus toko (ON DELETE CASCADE membersihkan data operasional toko)
      const { error: delStoreErr } = await supabaseAdmin
        .from('stores')
        .delete()
        .eq('id', storeId);

      if (delStoreErr) {
        return jsonResponse(
          500,
          { success: false, error: `Gagal menghapus toko: ${delStoreErr.message}` },
          corsHeaders
        );
      }

      // Opsional: hapus akun auth.users yang sudah tidak terhubung ke toko lain
      let deletedAuthCount = 0;
      const shouldDeleteAuth = body.delete_auth_users !== false;

      if (shouldDeleteAuth && memberUserIds.length > 0) {
        for (const uid of memberUserIds) {
          if (superAdminSet.has(uid) || uid === userData.user.id) continue;
          const { count: remainingCount } = await supabaseAdmin
            .from('store_members')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', uid);

          if ((remainingCount ?? 0) === 0) {
            const { error: delAuthErr } = await supabaseAdmin.auth.admin.deleteUser(uid);
            if (!delAuthErr) {
              deletedAuthCount += 1;
            } else {
              console.warn(`Warning: failed deleting auth user ${uid}:`, delAuthErr.message);
            }
          }
        }
      }

      const authSuffix =
        deletedAuthCount > 0
          ? ` beserta ${deletedAuthCount} akun login terkait.`
          : '.';

      return jsonResponse(
        200,
        {
          success: true,
          message: `Toko "${expectedName}" berhasil dihapus permanen${authSuffix}`,
          deleted_store_id: storeId,
          deleted_auth_count: deletedAuthCount
        },
        corsHeaders
      );
    }

    return jsonResponse(
      400,
      { success: false, error: 'Aksi tidak dikenali.' },
      corsHeaders
    );
  } catch (err) {
    console.error('Unhandled error in manage-license:', err);
    return jsonResponse(
      500,
      { success: false, error: 'Terjadi kesalahan internal server.' },
      corsHeaders
    );
  }
});
