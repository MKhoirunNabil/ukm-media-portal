/**
 * upload-session — POST /
 *
 * Public endpoint (no login). Validates the upload code and global toggle,
 * then asks Google Drive to create a resumable upload session rooted in the
 * event collection's folder. Returns the session URI the browser PUTs bytes
 * to — file bytes never touch Supabase.
 */

import {
  corsOptions,
  errorResponse,
  fileExtension,
  getRequestOrigin,
  getSupabaseAdmin,
  getSettings,
  getValidAccessToken,
  json,
} from '../shared/lib.ts';

Deno.serve({ port: Number(Deno.env.get('PORT') ?? 8000) }, async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions(req);
    if (req.method !== 'POST') {
      return errorResponse(req, 'Metode tidak didukung. Gunakan POST.', 405);
    }

    // Origin request asli (yang diizinkan) — dikirim ke Google agar
    // izin CORS Drive terikat pada domain yang benar (prod atau localhost).
    const envOrigin = getRequestOrigin(req);

    const body = await req.json().catch(() => null);
    if (!body) {
      return errorResponse(req, 'Isi permintaan tidak valid.', 400);
    }

    const { code, collection_id, filename, mime_type, file_size } = body as {
      code?: string;
      collection_id?: string;
      filename?: string;
      mime_type?: string;
      file_size?: number;
    };

    if (!code) return errorResponse(req, 'Kode akses upload diperlukan.', 400);
    if (!collection_id) return errorResponse(req, 'Pilih sesi acara terlebih dahulu.', 400);
    if (!filename || file_size === undefined) {
      return errorResponse(req, 'Informasi file tidak lengkap.', 400);
    }

    const settings = await getSettings();

    // Global kill-switch.
    if (settings.upload_enabled !== 'true') {
      return errorResponse(req, 'Upload saat ini ditutup oleh panitia.', 403);
    }

    // Access code.
    const expectedCode = (settings.upload_code || '').trim();
    if (!expectedCode || code.trim() !== expectedCode) {
      return errorResponse(req, 'Kode akses upload tidak valid.', 422);
    }

    // Extension whitelist.
    const ext = fileExtension(filename);
    const allowed = settings.allowed_extensions
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    if (!allowed.includes(ext)) {
      return errorResponse(req, 
        `Jenis file tidak diizinkan. Hanya diperbolehkan: ${allowed.join(', ')}.`,
        422,
      );
    }

    // Size limit.
    const maxBytes = Number(settings.max_file_size_mb) * 1024 * 1024;
    if (!Number.isFinite(file_size) || file_size <= 0) {
      return errorResponse(req, 'Ukuran file tidak valid.', 422);
    }
    if (file_size > maxBytes) {
      return errorResponse(req, 
        `Ukuran file melebihi batas maksimal ${settings.max_file_size_mb} MB.`,
        422,
      );
    }

    // Collection must exist and be active.
    const supabase = await getSupabaseAdmin();
    const { data: collections, error: colErr } = await supabase
      .from('collections')
      .select('id, name, slug, drive_folder_id, is_active')
      .eq('id', collection_id)
      .maybeSingle();
    if (colErr) throw new Error(`Gagal memuat sesi acara: ${colErr.message}`);
    const collection = collections as {
      id: string;
      name: string;
      slug: string;
      drive_folder_id: string | null;
      is_active: boolean;
    } | null;
    if (!collection || !collection.is_active) {
      return errorResponse(req, 'Sesi acara tidak ditemukan atau sudah tidak aktif.', 422);
    }
    if (!collection.drive_folder_id) {
      return errorResponse(req, 'Folder Drive untuk sesi ini belum dibuat.', 422);
    }

    // MIME: derive from extension when the client didn't provide one.
    const mimeType = mime_type || mimeFromExtension(ext);

    // Create the resumable upload session in Google Drive.
    const token = await getValidAccessToken();
    const sanitizedName = filename.replace(/[/\\]/g, '_').slice(0, 255);
    const sessionRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(file_size),
          Origin: envOrigin,
        },
        body: JSON.stringify({
          name: sanitizedName,
          parents: [collection.drive_folder_id],
          mimeType,
        }),
      },
    );

    if (!sessionRes.ok) {
      const detail = await sessionRes.text();
      return errorResponse(req, `Gagal membuat sesi upload di Drive: ${detail}`, 502);
    }

    const driveSessionUrl = sessionRes.headers.get('Location');
    if (!driveSessionUrl) {
      return errorResponse(req, 'Google Drive tidak mengembalikan tautan upload.', 502);
    }

    // Persist session tracking row.
    const sessionIdentifier = crypto.randomUUID();
    const { error: insertErr } = await supabase.from('upload_sessions').insert({
      session_identifier: sessionIdentifier,
      collection_id: collection.id,
      original_filename: sanitizedName,
      file_size,
      mime_type: mimeType,
      uploader_name: (body.uploader_name as string | undefined) ?? null,
      status: 'uploading',
      drive_session_url: driveSessionUrl,
    });
    if (insertErr) {
      // Non-fatal: upload can still proceed; recording is best-effort.
      console.error('Gagal mencatat sesi upload:', insertErr.message);
    }

    return json(req, {
      session_identifier: sessionIdentifier,
      upload_url: driveSessionUrl,
      chunk_size: 8388608,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan.';
    return errorResponse(req, message, 500);
  }
});

function mimeFromExtension(ext: string): string {
  const map: Record<string, string> = {
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    webm: 'video/webm',
    avi: 'video/x-msvideo',
    m4v: 'video/x-m4v',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
  };
  return map[ext] ?? 'application/octet-stream';
}
