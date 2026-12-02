/**
 * admin-settings — authenticated admin read/write of non-secret settings.
 *
 * GET  / → status: Google Drive connection state, root folder id, upload
 *          code (shown to admins so they can manage the QR codes), upload
 *          toggle, size limit, allowed extensions. Tokens are never sent.
 * POST / → save drive_root_folder_id / upload_code / upload_enabled /
 *          max_file_size_mb / allowed_extensions.
 */

import {
  corsOptions,
  errorResponse,
  getSettings,
  json,
  updateSetting,
  verifySupabaseJwt,
} from '../shared/lib.ts';

Deno.serve(async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions();

    const userId = await verifySupabaseJwt(req.headers.get('Authorization'));
    if (!userId) {
      return errorResponse('Sesi admin tidak valid. Silakan masuk kembali.', 401);
    }

    if (req.method === 'GET') {
      const settings = await getSettings();
      return json({
        google_connected: Boolean(settings.google_refresh_token) || Boolean(settings.google_access_token),
        google_expires_at: settings.google_token_expires_at ?? null,
        drive_root_folder_id: settings.drive_root_folder_id,
        upload_code: settings.upload_code,
        upload_enabled: settings.upload_enabled === 'true',
        max_file_size_mb: settings.max_file_size_mb,
        allowed_extensions: settings.allowed_extensions,
      });
    }

    if (req.method === 'POST') {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object') {
        return errorResponse('Isi permintaan tidak valid.', 400);
      }

      const updates: Array<[string, string]> = [];

      if (typeof body.drive_root_folder_id === 'string') {
        updates.push(['drive_root_folder_id', body.drive_root_folder_id.trim()]);
      }
      if (typeof body.upload_code === 'string') {
        updates.push(['upload_code', body.upload_code.trim()]);
      }
      if (typeof body.upload_enabled === 'boolean') {
        updates.push(['upload_enabled', body.upload_enabled ? 'true' : 'false']);
      }
      if (typeof body.max_file_size_mb === 'string' || typeof body.max_file_size_mb === 'number') {
        const mb = Number(body.max_file_size_mb);
        if (!Number.isFinite(mb) || mb < 1 || mb > 102400) {
          return errorResponse('Batas ukuran file harus antara 1 dan 102400 MB.', 422);
        }
        updates.push(['max_file_size_mb', String(Math.floor(mb))]);
      }
      if (typeof body.allowed_extensions === 'string') {
        const exts = body.allowed_extensions
          .split(',')
          .map((e: string) => e.trim().toLowerCase().replace(/^\./, ''))
          .filter(Boolean);
        if (exts.length === 0) {
          return errorResponse('Daftar ekstensi tidak boleh kosong.', 422);
        }
        updates.push(['allowed_extensions', exts.join(',')]);
      }

      for (const [key, value] of updates) {
        await updateSetting(key, value);
      }

      const settings = await getSettings();
      return json({
        ok: true,
        drive_root_folder_id: settings.drive_root_folder_id,
        upload_code: settings.upload_code,
        upload_enabled: settings.upload_enabled === 'true',
        max_file_size_mb: settings.max_file_size_mb,
        allowed_extensions: settings.allowed_extensions,
      });
    }

    return errorResponse('Metode tidak didukung.', 405);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan.';
    return errorResponse(message, 500);
  }
});
