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
  extractDriveFolderId,
  getSettings,
  json,
  updateSetting,
  verifySupabaseJwt,
} from '../shared/lib.ts';

Deno.serve({ port: Number(Deno.env.get('PORT') ?? 8000) }, async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions(req);

    const userId = await verifySupabaseJwt(req.headers.get('Authorization'));
    if (!userId) {
      return errorResponse(req, 'Sesi admin tidak valid. Silakan masuk kembali.', 401);
    }

    if (req.method === 'GET') {
      const settings = await getSettings();
      return json(req, {
        google_connected: Boolean(settings.google_refresh_token) || Boolean(settings.google_access_token),
        google_expires_at: settings.google_token_expires_at ?? null,
        drive_root_folder_id: settings.drive_root_folder_id,
        upload_code: settings.upload_code,
        upload_enabled: settings.upload_enabled === 'true',
        max_file_size_mb: settings.max_file_size_mb,
        allowed_extensions: settings.allowed_extensions,
        gallery_enabled: settings.gallery_enabled === 'true',
        gallery_allow_download: settings.gallery_allow_download === 'true',
      });
    }

    if (req.method === 'POST') {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object') {
        return errorResponse(req, 'Isi permintaan tidak valid.', 400);
      }

      const updates: Array<[string, string]> = [];

      if (typeof body.drive_root_folder_id === 'string') {
        updates.push(['drive_root_folder_id', extractDriveFolderId(body.drive_root_folder_id)]);
      }
      if (typeof body.upload_code === 'string') {
        updates.push(['upload_code', body.upload_code.trim()]);
      }
      if (typeof body.upload_enabled === 'boolean') {
        updates.push(['upload_enabled', body.upload_enabled ? 'true' : 'false']);
      }
      if (typeof body.gallery_enabled === 'boolean') {
        updates.push(['gallery_enabled', body.gallery_enabled ? 'true' : 'false']);
      }
      if (typeof body.gallery_allow_download === 'boolean') {
        updates.push(['gallery_allow_download', body.gallery_allow_download ? 'true' : 'false']);
      }
      if (typeof body.max_file_size_mb === 'string' || typeof body.max_file_size_mb === 'number') {
        const mb = Number(body.max_file_size_mb);
        if (!Number.isFinite(mb) || mb < 1 || mb > 102400) {
          return errorResponse(req, 'Batas ukuran file harus antara 1 dan 102400 MB.', 422);
        }
        updates.push(['max_file_size_mb', String(Math.floor(mb))]);
      }
      if (typeof body.allowed_extensions === 'string') {
        const exts = body.allowed_extensions
          .split(',')
          .map((e: string) => e.trim().toLowerCase().replace(/^\./, ''))
          .filter(Boolean);
        if (exts.length === 0) {
          return errorResponse(req, 'Daftar ekstensi tidak boleh kosong.', 422);
        }
        updates.push(['allowed_extensions', exts.join(',')]);
      }

      for (const [key, value] of updates) {
        await updateSetting(key, value);
      }

      const settings = await getSettings();
      return json(req, {
        ok: true,
        drive_root_folder_id: settings.drive_root_folder_id,
        upload_code: settings.upload_code,
        upload_enabled: settings.upload_enabled === 'true',
        max_file_size_mb: settings.max_file_size_mb,
        allowed_extensions: settings.allowed_extensions,
        gallery_enabled: settings.gallery_enabled === 'true',
        gallery_allow_download: settings.gallery_allow_download === 'true',
      });
    }

    return errorResponse(req, 'Metode tidak didukung.', 405);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan.';
    return errorResponse(req, message, 500);
  }
});
