/**
 * upload-complete — POST /
 *
 * Public, idempotent completion endpoint. Accepts
 *   { session_identifier, drive_file_id? }
 *
 * If drive_file_id is missing (browser lost the final 200/201 response),
 * probes the resumable session status with a zero-length PUT carrying
 * Content-Range: "bytes star/size". Then verifies the file metadata on
 * Drive, records the verified upload, and returns a receipt.
 */

import {
  corsOptions,
  errorResponse,
  getSupabaseAdmin,
  getValidAccessToken,
  json,
} from '../shared/lib.ts';

Deno.serve({ port: Number(Deno.env.get('PORT') ?? 8000) }, async (req: Request) => {
  try {
    if (req.method === 'OPTIONS') return corsOptions(req);
    if (req.method !== 'POST') {
      return errorResponse(req, 'Metode tidak didukung. Gunakan POST.', 405);
    }

    const body = await req.json().catch(() => null);
    if (!body) {
      return errorResponse(req, 'Isi permintaan tidak valid.', 400);
    }

    const sessionIdentifier: string | undefined = body.session_identifier;
    const driveFileId: string | undefined = body.drive_file_id;
    if (!sessionIdentifier) {
      return errorResponse(req, 'session_identifier diperlukan.', 400);
    }

    const supabase = await getSupabaseAdmin();
    const { data: sessionRow, error: selErr } = await supabase
      .from('upload_sessions')
      .select('*')
      .eq('session_identifier', sessionIdentifier)
      .maybeSingle();
    if (selErr) throw new Error(`Gagal memuat sesi upload: ${selErr.message}`);
    const session = sessionRow as Record<string, unknown> | null;
    if (!session) {
      return errorResponse(req, 'Sesi upload tidak ditemukan atau telah selesai.', 404);
    }
    if (session.status === 'completed') {
      const { data: existing } = await supabase
        .from('uploads')
        .select('*')
        .eq('drive_file_id', driveFileId as string)
        .maybeSingle();
      if (existing) {
        return json(req, { status: 'completed', receipt: existing }, 200);
      }
    }

    let fileId = driveFileId as string | undefined;
    const fileSize = session.file_size as number | null;
    const driveSessionUrl = session.drive_session_url as string | null;

    // --- Probe the resumable session when the final response was lost --------
    if (!fileId) {
      if (!driveSessionUrl || !fileSize) {
        return errorResponse(req, 'Sesi upload tidak lengkap; tidak dapat memverifikasi.', 422);
      }
      const token = await getValidAccessToken();
      const probeRes = await fetch(driveSessionUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Range': `bytes */${fileSize}`,
          'Content-Length': '0',
        },
      });

      if (probeRes.status === 308) {
        // Still incomplete.
        const range = probeRes.headers.get('Range');
        const received = range
          ? parseInt(range.replace('bytes ', ''), 10)
          : (session.bytes_received as number) ?? 0;
        await supabase
          .from('upload_sessions')
          .update({ bytes_received: received, status: 'uploading' })
          .eq('id', session.id);
        return json(req, { status: 'processing', bytes_received: received }, 202);
      }

      if (probeRes.status !== 200 && probeRes.status !== 201) {
        return errorResponse(req, 
          `Google Drive melaporkan sesi upload belum selesai (status ${probeRes.status}).`,
          409,
        );
      }

      const meta = (await probeRes.json()) as { id?: string };
      fileId = meta.id;
      if (!fileId) {
        return errorResponse(req, 'Google Drive tidak mengembalikan ID file.', 502);
      }
    }

    // --- Verify file on Drive -------------------------------------------------
    const token = await getValidAccessToken();
    const verifyRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,webViewLink&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!verifyRes.ok) {
      const detail = await verifyRes.text();
      return errorResponse(req, `Gagal memverifikasi file di Drive: ${detail}`, 502);
    }
    const file = (await verifyRes.json()) as {
      id: string;
      name: string;
      mimeType: string;
      size: string;
      webViewLink: string;
    };

    // --- Record verified upload (idempotent) ---------------------------------
    const { error: upErr } = await supabase.from('uploads').upsert({
      collection_id: session.collection_id ?? null,
      upload_session_id: session.id,
      original_filename: session.original_filename ?? file.name,
      mime_type: session.mime_type ?? file.mimeType,
      file_size: Number(file.size) || (session.file_size as number),
      drive_file_id: file.id,
      drive_web_view_link: file.webViewLink,
      uploader_name: (session.uploader_name as string) ?? null,
    });
    if (upErr) throw new Error(`Gagal mencatat upload: ${upErr.message}`);

    const { error: sessErr } = await supabase
      .from('upload_sessions')
      .update({ status: 'completed', drive_file_id: file.id, bytes_received: fileSize ?? 0 })
      .eq('id', session.id);
    if (sessErr) throw new Error(`Gagal menyelesaikan sesi upload: ${sessErr.message}`);

    return json(req, {
      status: 'completed',
      receipt: {
        drive_file_id: file.id,
        name: file.name,
        mime_type: file.mimeType,
        size: file.size,
        web_view_link: file.webViewLink,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan.';
    return errorResponse(req, message, 500);
  }
});
