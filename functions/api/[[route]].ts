/**
 * Cloudflare Pages Functions — Unified API & Media Proxy Router (`/api/*`)
 *
 * Zero-egress-fee streaming/thumbnail proxy + D1 metadata + Google Drive API v3.
 */

import {
  safeEqual,
  signAdminJwt,
  signGalleryToken,
  verifyAdminJwt,
  verifyGalleryToken,
} from '../_lib/crypto'
import {
  extractDriveFolderId,
  getSettings,
  listActiveCollections,
  listAllCollections,
  updateSetting,
} from '../_lib/db'
import {
  assertWithinRoot,
  buildOAuthConsentUrl,
  exchangeCodeForTokens,
  fileExtension,
  getValidAccessToken,
  isDescendant,
  isImageMime,
  isVideoMime,
  isWithinAnyFolder,
  listChildren,
  mimeFromExtension,
  NotFoundError,
  slugify,
} from '../_lib/drive'
import { corsOptions, errorResponse, getAllowedOrigin, json } from '../_lib/http'
import type { DriveFile, Env, EventContext } from '../_lib/types'

export async function onRequest(context: EventContext): Promise<Response> {
  const { request: req, env } = context

  try {
    if (req.method === 'OPTIONS') return corsOptions(req, env)

    if (!env.DB) {
      return errorResponse(
        req,
        env,
        'Database D1 (binding DB) belum terhubung di Cloudflare Pages.',
        503,
      )
    }

    const url = new URL(req.url)
    const path = url.pathname.replace(/^\/api/, '') || '/'
    const sp = url.searchParams

    // =========================================================================
    // 1. PUBLIC CONFIG & COLLECTIONS
    // =========================================================================

    if (path === '/public/settings' && req.method === 'GET') {
      const s = await getSettings(env.DB)
      return json(req, env, {
        upload_enabled: s.upload_enabled === 'true',
        allowed_extensions: s.allowed_extensions,
        max_file_size_mb: Math.max(1, Number(s.max_file_size_mb) || 10240),
        gallery_enabled: s.gallery_enabled === 'true',
        gallery_allow_download: s.gallery_allow_download === 'true',
      })
    }

    if (path === '/public/collections' && req.method === 'GET') {
      const cols = await listActiveCollections(env.DB)
      return json(
        req,
        env,
        cols.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
      )
    }

    // =========================================================================
    // 2. PUBLIC UPLOAD (Direct resumable to Google Drive)
    // =========================================================================

    if (path === '/upload/session' && req.method === 'POST') {
      return handleUploadSession(req, env)
    }

    if (path === '/upload/complete' && req.method === 'POST') {
      return handleUploadComplete(req, env)
    }

    // =========================================================================
    // 3. PUBLIC GALLERY (Read-only, gated by shared upload_code + HMAC token)
    // =========================================================================

    if (path.startsWith('/public-media')) {
      return handlePublicMedia(req, env, path.replace(/^\/public-media/, '') || '/', sp)
    }

    // =========================================================================
    // 4. ADMIN AUTH
    // =========================================================================

    if (path === '/auth/login' && req.method === 'POST') {
      const body = (await req.json().catch(() => null)) as {
        email?: string
        password?: string
      } | null
      const email = (body?.email || '').trim().toLowerCase()
      const password = body?.password || ''
      const expectedEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase()
      const expectedPass = env.ADMIN_PASSWORD || ''

      if (!expectedEmail || !expectedPass) {
        return errorResponse(
          req,
          env,
          'ADMIN_EMAIL dan ADMIN_PASSWORD belum dikonfigurasi di Cloudflare Pages.',
          503,
        )
      }
      if (!email || !password) {
        return errorResponse(req, env, 'Masukkan email dan kata sandi.', 400)
      }

      const [emailOk, passOk] = await Promise.all([
        safeEqual(email, expectedEmail),
        safeEqual(password, expectedPass),
      ])
      if (!emailOk || !passOk) {
        return errorResponse(req, env, 'Email atau kata sandi salah.', 401)
      }

      const signed = await signAdminJwt(env, expectedEmail)
      return json(req, env, {
        token: signed.token,
        email: expectedEmail,
        expires_at: signed.expiresAt,
      })
    }

    if (path === '/auth/me' && req.method === 'GET') {
      const adminEmail = await verifyAdminJwt(env, req.headers.get('Authorization'))
      if (!adminEmail) {
        return errorResponse(req, env, 'Sesi admin tidak valid. Silakan masuk kembali.', 401)
      }
      return json(req, env, { authenticated: true, email: adminEmail })
    }

    // =========================================================================
    // 5. ADMIN ROUTES (Require valid Admin JWT)
    // =========================================================================

    if (path.startsWith('/admin/')) {
      const authHeader =
        req.headers.get('Authorization') ??
        (sp.get('token') ? `Bearer ${sp.get('token')}` : null)
      const adminEmail = await verifyAdminJwt(env, authHeader)
      if (!adminEmail) {
        return errorResponse(req, env, 'Sesi admin tidak valid. Silakan masuk kembali.', 401)
      }

      // ---- Admin Settings ---------------------------------------------------
      if (path === '/admin/settings') {
        return handleAdminSettings(req, env)
      }

      // ---- Admin Google OAuth -----------------------------------------------
      if (path === '/admin/google-oauth/connect' && req.method === 'GET') {
        return json(req, env, { url: buildOAuthConsentUrl(env) })
      }
      if (path === '/admin/google-oauth/callback' && req.method === 'POST') {
        const body = (await req.json().catch(() => null)) as { code?: string } | null
        const code = typeof body?.code === 'string' ? body.code.trim() : ''
        if (!code) return errorResponse(req, env, 'Kode otorisasi Google tidak tersedia.', 400)
        const tokens = await exchangeCodeForTokens(env, code)
        await updateSetting(env.DB, 'google_access_token', tokens.access_token)
        if (tokens.refresh_token) {
          await updateSetting(env.DB, 'google_refresh_token', tokens.refresh_token)
        }
        await updateSetting(
          env.DB,
          'google_token_expires_at',
          new Date(tokens.expires_at).toISOString(),
        )
        const settings = await getSettings(env.DB)
        return json(req, env, {
          connected: true,
          expires_at: new Date(tokens.expires_at).toISOString(),
          has_root_folder: Boolean(settings.drive_root_folder_id),
        })
      }

      // ---- Admin Collections ------------------------------------------------
      if (path === '/admin/collections' && req.method === 'GET') {
        const rows = await listAllCollections(env.DB)
        return json(
          req,
          env,
          rows.map((r) => ({
            id: r.id,
            name: r.name,
            slug: r.slug,
            drive_folder_id: r.drive_folder_id,
            is_active: r.is_active === 1,
            created_at: r.created_at,
          })),
        )
      }

      const colMatch = path.match(/^\/admin\/collections\/([^/]+)$/)
      if (colMatch) {
        const colId = decodeURIComponent(colMatch[1])
        if (req.method === 'PATCH') {
          const body = (await req.json().catch(() => null)) as {
            is_active?: boolean
            name?: string
          } | null
          if (!body) return errorResponse(req, env, 'Isi permintaan tidak valid.', 400)
          if (typeof body.is_active === 'boolean') {
            await env.DB.prepare('UPDATE collections SET is_active = ?1 WHERE id = ?2')
              .bind(body.is_active ? 1 : 0, colId)
              .run()
          }
          if (typeof body.name === 'string' && body.name.trim()) {
            await env.DB.prepare('UPDATE collections SET name = ?1 WHERE id = ?2')
              .bind(body.name.trim(), colId)
              .run()
          }
          return json(req, env, { ok: true })
        }
        if (req.method === 'DELETE') {
          await env.DB.prepare('DELETE FROM collections WHERE id = ?1').bind(colId).run()
          return json(req, env, { ok: true })
        }
      }

      // ---- Admin Media ------------------------------------------------------
      if (path.startsWith('/admin/media')) {
        return handleAdminMedia(req, env, path.replace(/^\/admin\/media/, '') || '/', sp)
      }
    }

    return errorResponse(req, env, 'Rute API tidak ditemukan.', 404)
  } catch (err) {
    if (err instanceof NotFoundError) {
      return errorResponse(req, env, err.message, 404)
    }
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan pada server.'
    return errorResponse(req, env, message, 500)
  }
}

// =============================================================================
// UPLOAD HANDLERS
// =============================================================================

async function handleUploadSession(req: Request, env: Env): Promise<Response> {
  const body = (await req.json().catch(() => null)) as {
    code?: string
    collection_id?: string
    filename?: string
    mime_type?: string
    file_size?: number
    uploader_name?: string
  } | null
  if (!body) return errorResponse(req, env, 'Isi permintaan tidak valid.', 400)

  const { code, collection_id, filename, mime_type, file_size, uploader_name } = body
  if (!code) return errorResponse(req, env, 'Kode akses upload diperlukan.', 400)
  if (!collection_id) return errorResponse(req, env, 'Pilih sesi acara terlebih dahulu.', 400)
  if (!filename || file_size === undefined) {
    return errorResponse(req, env, 'Informasi file tidak lengkap.', 400)
  }

  const settings = await getSettings(env.DB)
  if (settings.upload_enabled !== 'true') {
    return errorResponse(req, env, 'Upload saat ini ditutup oleh panitia.', 403)
  }

  const expectedCode = (settings.upload_code || '').trim()
  if (!expectedCode || !(await safeEqual(code.trim(), expectedCode))) {
    return errorResponse(req, env, 'Kode akses upload tidak valid.', 422)
  }

  const ext = fileExtension(filename)
  const allowed = settings.allowed_extensions
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (!allowed.includes(ext)) {
    return errorResponse(
      req,
      env,
      `Jenis file tidak diizinkan. Hanya diperbolehkan: ${allowed.join(', ')}.`,
      422,
    )
  }

  const maxBytes = Number(settings.max_file_size_mb) * 1024 * 1024
  if (!Number.isFinite(file_size) || file_size <= 0) {
    return errorResponse(req, env, 'Ukuran file tidak valid.', 422)
  }
  if (file_size > maxBytes) {
    return errorResponse(
      req,
      env,
      `Ukuran file melebihi batas maksimal ${settings.max_file_size_mb} MB.`,
      422,
    )
  }

  const collection = await env.DB.prepare(
    'SELECT id, name, slug, drive_folder_id, is_active FROM collections WHERE id = ?1',
  )
    .bind(collection_id)
    .first<{
      id: string
      name: string
      slug: string
      drive_folder_id: string | null
      is_active: number
    }>()

  if (!collection || collection.is_active !== 1) {
    return errorResponse(req, env, 'Sesi acara tidak ditemukan atau sudah tidak aktif.', 422)
  }
  if (!collection.drive_folder_id) {
    return errorResponse(req, env, 'Folder Drive untuk sesi ini belum dibuat.', 422)
  }

  const mimeType = mime_type || mimeFromExtension(ext)
  const token = await getValidAccessToken(env)
  const sanitizedName = filename.replace(/[/\\]/g, '_').slice(0, 255)
  const origin = getAllowedOrigin(req, env)

  const sessionRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(file_size),
        Origin: origin,
      },
      body: JSON.stringify({
        name: sanitizedName,
        parents: [collection.drive_folder_id],
        mimeType,
      }),
    },
  )

  if (!sessionRes.ok) {
    return errorResponse(req, env, `Gagal membuat sesi upload di Drive (status ${sessionRes.status}).`, 502)
  }

  const driveSessionUrl = sessionRes.headers.get('Location')
  if (!driveSessionUrl) {
    return errorResponse(req, env, 'Google Drive tidak mengembalikan tautan upload.', 502)
  }

  const sessionIdentifier = crypto.randomUUID()
  const rowId = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO upload_sessions
      (id, session_identifier, collection_id, original_filename, file_size, mime_type, uploader_name, status, drive_session_url, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'uploading', ?8, ?9)`,
  )
    .bind(
      rowId,
      sessionIdentifier,
      collection.id,
      sanitizedName,
      file_size,
      mimeType,
      uploader_name ?? null,
      driveSessionUrl,
      new Date().toISOString(),
    )
    .run()

  return json(req, env, {
    session_identifier: sessionIdentifier,
    upload_url: driveSessionUrl,
    chunk_size: 8388608,
  })
}

async function handleUploadComplete(req: Request, env: Env): Promise<Response> {
  const body = (await req.json().catch(() => null)) as {
    session_identifier?: string
    drive_file_id?: string
  } | null
  if (!body?.session_identifier) {
    return errorResponse(req, env, 'session_identifier diperlukan.', 400)
  }

  const session = await env.DB.prepare('SELECT * FROM upload_sessions WHERE session_identifier = ?1')
    .bind(body.session_identifier)
    .first<{
      id: string
      collection_id: string | null
      original_filename: string | null
      file_size: number | null
      mime_type: string | null
      uploader_name: string | null
      status: string
      bytes_received: number
      drive_session_url: string | null
      drive_file_id: string | null
    }>()

  if (!session) {
    return errorResponse(req, env, 'Sesi upload tidak ditemukan.', 404)
  }

  if (session.status === 'completed' && session.drive_file_id) {
    const existing = await env.DB.prepare('SELECT * FROM uploads WHERE drive_file_id = ?1')
      .bind(session.drive_file_id)
      .first()
    if (existing) {
      return json(req, env, { status: 'completed', receipt: existing })
    }
  }

  const settings = await getSettings(env.DB)
  const token = await getValidAccessToken(env)
  let fileId = body.drive_file_id || session.drive_file_id || undefined

  if (!fileId) {
    if (!session.drive_session_url || !session.file_size) {
      return errorResponse(req, env, 'Sesi upload tidak lengkap; tidak dapat memverifikasi.', 422)
    }
    const probeRes = await fetch(session.drive_session_url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Range': `bytes */${session.file_size}`,
        'Content-Length': '0',
      },
    })

    if (probeRes.status === 308) {
      const range = probeRes.headers.get('Range')
      const match = range?.match(/bytes=\d+-(\d+)/)
      const received = match ? parseInt(match[1], 10) + 1 : session.bytes_received ?? 0
      await env.DB.prepare(
        "UPDATE upload_sessions SET bytes_received = ?1, status = 'uploading' WHERE id = ?2",
      )
        .bind(received, session.id)
        .run()
      return json(req, env, { status: 'processing', bytes_received: received }, 202)
    }

    if (probeRes.status !== 200 && probeRes.status !== 201) {
      return errorResponse(
        req,
        env,
        `Google Drive melaporkan sesi upload belum selesai (status ${probeRes.status}).`,
        409,
      )
    }

    const meta = (await probeRes.json()) as { id?: string }
    fileId = meta.id
    if (!fileId) {
      return errorResponse(req, env, 'Google Drive tidak mengembalikan ID file.', 502)
    }
  }

  // Verify the file exists and resides inside the root folder.
  const file = await assertWithinRoot(token, fileId, settings.drive_root_folder_id)

  await env.DB.prepare(
    `INSERT INTO uploads
      (id, collection_id, upload_session_id, original_filename, mime_type, file_size, drive_file_id, drive_web_view_link, uploader_name, uploaded_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
     ON CONFLICT(drive_file_id) DO UPDATE SET
       original_filename = excluded.original_filename,
       file_size = excluded.file_size`,
  )
    .bind(
      crypto.randomUUID(),
      session.collection_id ?? null,
      session.id,
      session.original_filename ?? file.name,
      session.mime_type ?? file.mimeType,
      Number(file.size) || session.file_size || 0,
      file.id,
      file.webViewLink ?? null,
      session.uploader_name ?? null,
      new Date().toISOString(),
    )
    .run()

  await env.DB.prepare(
    "UPDATE upload_sessions SET status = 'completed', drive_file_id = ?1, bytes_received = ?2 WHERE id = ?3",
  )
    .bind(file.id, session.file_size ?? 0, session.id)
    .run()

  return json(req, env, {
    status: 'completed',
    receipt: {
      drive_file_id: file.id,
      name: file.name,
      mime_type: file.mimeType,
      size: file.size ?? String(session.file_size ?? 0),
      web_view_link: file.webViewLink ?? '',
    },
  })
}

// =============================================================================
// ADMIN SETTINGS
// =============================================================================

async function handleAdminSettings(req: Request, env: Env): Promise<Response> {
  if (req.method === 'GET') {
    const s = await getSettings(env.DB)
    return json(req, env, {
      google_connected: Boolean(s.google_refresh_token) || Boolean(s.google_access_token),
      google_expires_at: s.google_token_expires_at ?? null,
      drive_root_folder_id: s.drive_root_folder_id,
      upload_code: s.upload_code,
      upload_enabled: s.upload_enabled === 'true',
      gallery_enabled: s.gallery_enabled === 'true',
      gallery_allow_download: s.gallery_allow_download === 'true',
      max_file_size_mb: s.max_file_size_mb,
      allowed_extensions: s.allowed_extensions,
    })
  }

  if (req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return errorResponse(req, env, 'Isi permintaan tidak valid.', 400)

    const updates: Array<[string, string]> = []
    if (typeof body.drive_root_folder_id === 'string') {
      updates.push(['drive_root_folder_id', extractDriveFolderId(body.drive_root_folder_id)])
    }
    if (typeof body.upload_code === 'string') {
      updates.push(['upload_code', body.upload_code.trim()])
    }
    if (typeof body.upload_enabled === 'boolean') {
      updates.push(['upload_enabled', body.upload_enabled ? 'true' : 'false'])
    }
    if (typeof body.gallery_enabled === 'boolean') {
      updates.push(['gallery_enabled', body.gallery_enabled ? 'true' : 'false'])
    }
    if (typeof body.gallery_allow_download === 'boolean') {
      updates.push(['gallery_allow_download', body.gallery_allow_download ? 'true' : 'false'])
    }
    if (typeof body.max_file_size_mb === 'string' || typeof body.max_file_size_mb === 'number') {
      const mb = Number(body.max_file_size_mb)
      if (!Number.isFinite(mb) || mb < 1 || mb > 102400) {
        return errorResponse(req, env, 'Batas ukuran file harus antara 1 dan 102400 MB.', 422)
      }
      updates.push(['max_file_size_mb', String(Math.floor(mb))])
    }
    if (typeof body.allowed_extensions === 'string') {
      const exts = body.allowed_extensions
        .split(',')
        .map((e) => e.trim().toLowerCase().replace(/^\./, ''))
        .filter(Boolean)
      if (exts.length === 0) {
        return errorResponse(req, env, 'Daftar ekstensi tidak boleh kosong.', 422)
      }
      updates.push(['allowed_extensions', exts.join(',')])
    }

    for (const [k, v] of updates) {
      await updateSetting(env.DB, k, v)
    }

    const s = await getSettings(env.DB)
    return json(req, env, {
      ok: true,
      drive_root_folder_id: s.drive_root_folder_id,
      upload_code: s.upload_code,
      upload_enabled: s.upload_enabled === 'true',
      gallery_enabled: s.gallery_enabled === 'true',
      gallery_allow_download: s.gallery_allow_download === 'true',
      max_file_size_mb: s.max_file_size_mb,
      allowed_extensions: s.allowed_extensions,
    })
  }

  return errorResponse(req, env, 'Metode tidak didukung.', 405)
}

// =============================================================================
// SHARED MEDIA STREAM & THUMBNAIL PROXY (Zero-egress on Cloudflare!)
// =============================================================================

async function proxyDriveThumb(
  req: Request,
  env: Env,
  fileId: string,
  rootId: string,
): Promise<Response> {
  const token = await getValidAccessToken(env)
  const meta = await assertWithinRoot(token, fileId, rootId)

  if (meta.thumbnailLink) {
    const thumbUrl = meta.thumbnailLink.replace(/=[^=]*$/, '=s480')
    let res = await fetch(thumbUrl, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) res = await fetch(thumbUrl)
    if (res.ok && res.body) {
      return new Response(res.body, {
        headers: {
          'Content-Type': res.headers.get('Content-Type') || 'image/jpeg',
          'Cache-Control': 'private, max-age=300',
          'Access-Control-Allow-Origin': getAllowedOrigin(req, env),
        },
      })
    }
  }

  if (isImageMime(meta.mimeType)) {
    const rawRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${token}` } },
    )
    if (rawRes.ok && rawRes.body) {
      return new Response(rawRes.body, {
        headers: {
          'Content-Type': rawRes.headers.get('Content-Type') || meta.mimeType || 'image/jpeg',
          'Cache-Control': 'private, max-age=300',
          'Access-Control-Allow-Origin': getAllowedOrigin(req, env),
        },
      })
    }
  }

  return errorResponse(req, env, 'File ini tidak memiliki thumbnail.', 404)
}

async function proxyDriveStream(
  req: Request,
  env: Env,
  fileId: string,
  rootId: string,
  wantsDownload: boolean,
): Promise<Response> {
  const token = await getValidAccessToken(env)
  const meta = await assertWithinRoot(token, fileId, rootId)

  const incomingRange = req.headers.get('Range')
  const driveHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  }
  if (incomingRange) driveHeaders.Range = incomingRange

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers: driveHeaders },
  )

  if (res.status === 404) return errorResponse(req, env, 'File tidak ditemukan.', 404)
  if (!res.ok && res.status !== 206) {
    return errorResponse(req, env, `Gagal streaming file (status ${res.status}).`, 502)
  }

  const outHeaders: Record<string, string> = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Access-Control-Allow-Origin': getAllowedOrigin(req, env),
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
  }
  const contentRange = res.headers.get('Content-Range')
  if (incomingRange && contentRange) outHeaders['Content-Range'] = contentRange
  const ctype = res.headers.get('Content-Type') || meta.mimeType
  if (ctype) outHeaders['Content-Type'] = ctype
  const clen = res.headers.get('Content-Length')
  if (clen) outHeaders['Content-Length'] = clen
  if (wantsDownload) {
    const safeName = (meta.name || 'media').replace(/["\\\r\n]/g, '_')
    outHeaders['Content-Disposition'] = `attachment; filename="${safeName}"`
  }

  if (!res.body) return errorResponse(req, env, 'Gagal membaca stream file.', 502)
  return new Response(res.body, { status: res.status, headers: outHeaders })
}

// =============================================================================
// PUBLIC GALLERY HANDLER
// =============================================================================

async function handlePublicMedia(
  req: Request,
  env: Env,
  subpath: string,
  sp: URLSearchParams,
): Promise<Response> {
  const settings = await getSettings(env.DB)
  if (settings.gallery_enabled !== 'true') {
    return errorResponse(req, env, 'Galeri publik saat ini ditutup oleh panitia.', 403)
  }

  if (subpath === '/auth' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { code?: string } | null
    const code = typeof body?.code === 'string' ? body.code.trim() : ''
    const expectedCode = (settings.upload_code || '').trim()
    if (!code) return errorResponse(req, env, 'Masukkan kode akses terlebih dahulu.', 400)
    if (!expectedCode || !(await safeEqual(code, expectedCode))) {
      return errorResponse(req, env, 'Kode akses tidak valid.', 422)
    }
    const signed = await signGalleryToken(env, expectedCode)
    return json(req, env, {
      token: signed.token,
      expires_at: signed.expiresAt,
      allow_download: settings.gallery_allow_download === 'true',
    })
  }

  const galleryToken = req.headers.get('X-Gallery-Token') ?? sp.get('token')
  if (!(await verifyGalleryToken(env, galleryToken, settings.upload_code))) {
    return errorResponse(
      req,
      env,
      'Sesi galeri tidak valid atau kedaluwarsa. Masukkan kode akses kembali.',
      401,
    )
  }

  if (!settings.drive_root_folder_id) {
    return errorResponse(req, env, 'Folder utama belum dikonfigurasi oleh panitia.', 503)
  }
  const rootId = settings.drive_root_folder_id
  const allowDownload = settings.gallery_allow_download === 'true'

  if (subpath === '/list' && req.method === 'GET') {
    const activeCols = (await listActiveCollections(env.DB)).filter((c) => Boolean(c.drive_folder_id))
    const folderId = (sp.get('folderId') || '').trim()
    const search = (sp.get('search') || '').trim()
    const type = sp.get('type') || 'all'
    const sort = sp.get('sort') || 'newest'
    const pageToken = sp.get('pageToken') || undefined

    if (!folderId || folderId === rootId) {
      let folders = activeCols.map((c) => ({
        id: c.drive_folder_id!,
        name: c.name,
        slug: c.slug,
        mimeType: 'application/vnd.google-apps.folder',
        createdTime: c.created_at,
        modifiedTime: c.created_at,
      }))
      if (search) {
        const needle = search.toLowerCase()
        folders = folders.filter((f) => f.name.toLowerCase().includes(needle))
      }
      if (type === 'videos' || type === 'images') folders = []
      return json(req, env, {
        items: folders,
        next_page_token: null,
        allow_download: allowDownload,
      })
    }

    const token = await getValidAccessToken(env)
    await assertWithinRoot(token, folderId, rootId)

    const activeSet = new Set(activeCols.map((c) => c.drive_folder_id!))
    if (!activeSet.has(folderId)) {
      const ok = await isWithinAnyFolder(token, folderId, activeSet, rootId)
      if (!ok) throw new NotFoundError('Sesi acara tidak ditemukan atau sudah tidak aktif.')
    }

    const { items, nextPageToken } = await listDriveFolder(token, folderId, {
      search,
      type,
      sort,
      pageToken,
      includeWebViewLink: false,
    })
    return json(req, env, {
      items,
      next_page_token: nextPageToken,
      allow_download: allowDownload,
    })
  }

  const thumbMatch = subpath.match(/^\/thumb\/([^/]+)$/)
  if (thumbMatch && req.method === 'GET') {
    return proxyDriveThumb(req, env, decodeURIComponent(thumbMatch[1]), rootId)
  }

  const streamMatch = subpath.match(/^\/stream\/([^/]+)$/)
  if (streamMatch && req.method === 'GET') {
    const wantsDownload = sp.get('download') === '1'
    if (wantsDownload && !allowDownload) {
      return errorResponse(req, env, 'Download file dinonaktifkan oleh panitia.', 403)
    }
    return proxyDriveStream(req, env, decodeURIComponent(streamMatch[1]), rootId, wantsDownload)
  }

  return errorResponse(req, env, 'Rute galeri tidak ditemukan.', 404)
}

// =============================================================================
// ADMIN MEDIA HANDLER
// =============================================================================

async function handleAdminMedia(
  req: Request,
  env: Env,
  subpath: string,
  sp: URLSearchParams,
): Promise<Response> {
  const settings = await getSettings(env.DB)
  if (!settings.drive_root_folder_id) {
    return errorResponse(req, env, 'Folder utama belum dikonfigurasi di Pengaturan.', 503)
  }
  const rootId = settings.drive_root_folder_id

  if (subpath === '/list' && req.method === 'GET') {
    const token = await getValidAccessToken(env)
    const folderId = sp.get('folderId') || rootId
    await assertWithinRoot(token, folderId, rootId)
    const { items, nextPageToken } = await listDriveFolder(token, folderId, {
      search: (sp.get('search') || '').trim(),
      type: sp.get('type') || 'all',
      sort: sp.get('sort') || 'newest',
      pageToken: sp.get('pageToken') || undefined,
      includeWebViewLink: true,
    })
    return json(req, env, { items, next_page_token: nextPageToken })
  }

  const thumbMatch = subpath.match(/^\/thumb\/([^/]+)$/)
  if (thumbMatch && req.method === 'GET') {
    return proxyDriveThumb(req, env, decodeURIComponent(thumbMatch[1]), rootId)
  }

  const streamMatch = subpath.match(/^\/stream\/([^/]+)$/)
  if (streamMatch && req.method === 'GET') {
    const wantsDownload = sp.get('download') === '1'
    return proxyDriveStream(req, env, decodeURIComponent(streamMatch[1]), rootId, wantsDownload)
  }

  if (subpath === '/folder' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as {
      name?: string
      slug?: string
      collection_id?: string
    } | null
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) return errorResponse(req, env, 'Nama folder diperlukan.', 400)

    const token = await getValidAccessToken(env)
    const res = await fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [rootId],
      }),
    })
    if (!res.ok) {
      return errorResponse(req, env, `Gagal membuat folder di Drive (status ${res.status}).`, 502)
    }
    const folder = (await res.json()) as DriveFile

    const slug = slugify(body?.slug, name)
    const existing = await env.DB.prepare('SELECT id FROM collections WHERE slug = ?1')
      .bind(slug)
      .first<{ id: string }>()

    let collectionId: string | null = body?.collection_id ?? null
    if (!collectionId && !existing) {
      collectionId = crypto.randomUUID()
      await env.DB.prepare(
        'INSERT INTO collections (id, name, slug, drive_folder_id, is_active, created_at) VALUES (?1, ?2, ?3, ?4, 1, ?5)',
      )
        .bind(collectionId, name, slug, folder.id, new Date().toISOString())
        .run()
    }

    return json(req, env, {
      folder: { id: folder.id, name: folder.name, mimeType: folder.mimeType },
      collection_id: collectionId,
    })
  }

  if (subpath === '/rename' && req.method === 'PATCH') {
    const body = (await req.json().catch(() => null)) as {
      itemId?: string
      newName?: string
    } | null
    const itemId = body?.itemId
    const newName = typeof body?.newName === 'string' ? body.newName.trim() : ''
    if (!itemId) return errorResponse(req, env, 'itemId diperlukan.', 400)
    if (!newName) return errorResponse(req, env, 'Nama baru diperlukan.', 400)
    if (itemId === rootId) return errorResponse(req, env, 'Folder utama tidak dapat diubah namanya.', 403)

    const token = await getValidAccessToken(env)
    const meta = await assertWithinRoot(token, itemId, rootId)
    const isFolder = meta.mimeType === 'application/vnd.google-apps.folder'

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?supportsAllDrives=true`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({ name: newName }),
      },
    )
    if (!res.ok) {
      return errorResponse(req, env, `Gagal mengubah nama di Drive (status ${res.status}).`, 502)
    }

    if (isFolder) {
      await env.DB.prepare('UPDATE collections SET name = ?1 WHERE drive_folder_id = ?2')
        .bind(newName, itemId)
        .run()
    } else {
      await env.DB.prepare('UPDATE uploads SET original_filename = ?1 WHERE drive_file_id = ?2')
        .bind(newName, itemId)
        .run()
    }

    return json(req, env, { ok: true, id: itemId, name: newName })
  }

  if (subpath === '/move' && req.method === 'PATCH') {
    const body = (await req.json().catch(() => null)) as {
      itemId?: string
      targetFolderId?: string
    } | null
    const itemId = body?.itemId
    const targetFolderId = body?.targetFolderId
    if (!itemId || !targetFolderId) {
      return errorResponse(req, env, 'itemId dan targetFolderId diperlukan.', 400)
    }
    if (itemId === rootId) return errorResponse(req, env, 'Folder utama tidak dapat dipindahkan.', 403)
    if (itemId === targetFolderId) {
      return errorResponse(req, env, 'Tidak dapat memindahkan folder ke dalam dirinya sendiri.', 422)
    }

    const token = await getValidAccessToken(env)
    const itemMeta = await assertWithinRoot(token, itemId, rootId)
    await assertWithinRoot(token, targetFolderId, rootId)

    if (itemMeta.mimeType === 'application/vnd.google-apps.folder') {
      if (await isDescendant(token, targetFolderId, itemId)) {
        return errorResponse(req, env, 'Tidak dapat memindahkan folder ke dalam turunannya sendiri.', 422)
      }
    }

    const moveParams = new URLSearchParams({
      addParents: targetFolderId,
      supportsAllDrives: 'true',
    })
    const oldParents = (itemMeta.parents ?? []).join(',')
    if (oldParents) moveParams.set('removeParents', oldParents)

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?${moveParams.toString()}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({}),
      },
    )
    if (!res.ok) {
      return errorResponse(req, env, `Gagal memindahkan item di Drive (status ${res.status}).`, 502)
    }

    return json(req, env, { ok: true, id: itemId, parents: [targetFolderId] })
  }

  if (subpath === '/item' && req.method === 'DELETE') {
    const body = (await req.json().catch(() => null)) as {
      itemId?: string
      confirm?: string
    } | null
    const itemId = body?.itemId
    if (!itemId) return errorResponse(req, env, 'itemId diperlukan.', 400)
    if (body?.confirm !== 'DELETE') {
      return errorResponse(req, env, 'Hapus item memerlukan konfirmasi: confirm "DELETE".', 422)
    }
    if (itemId === rootId) {
      return errorResponse(req, env, 'Folder utama tidak dapat dihapus.', 403)
    }

    const token = await getValidAccessToken(env)
    await deleteRecursive(env, token, itemId, rootId)
    return json(req, env, { ok: true, id: itemId, deleted: true })
  }

  return errorResponse(req, env, 'Rute media admin tidak ditemukan.', 404)
}

async function deleteRecursive(
  env: Env,
  token: string,
  itemId: string,
  rootId: string,
): Promise<void> {
  const meta = await assertWithinRoot(token, itemId, rootId)
  const isFolder = meta.mimeType === 'application/vnd.google-apps.folder'

  if (isFolder) {
    const children = await listChildren(token, itemId)
    for (const child of children) {
      await deleteRecursive(env, token, child.id, rootId)
    }
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(itemId)}?supportsAllDrives=true`,
    { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } },
  )
  if (!res.ok && res.status !== 204 && res.status !== 404) {
    throw new Error(`Gagal menghapus item di Drive (status ${res.status}).`)
  }

  if (isFolder) {
    await env.DB.prepare('DELETE FROM collections WHERE drive_folder_id = ?1').bind(itemId).run()
  } else {
    await env.DB.prepare('DELETE FROM uploads WHERE drive_file_id = ?1').bind(itemId).run()
  }
}

async function listDriveFolder(
  token: string,
  folderId: string,
  opts: {
    search: string
    type: string
    sort: string
    pageToken?: string
    includeWebViewLink: boolean
  },
): Promise<{ items: DriveFile[]; nextPageToken: string | null }> {
  const clauses = [`'${folderId}' in parents`, 'trashed = false']
  if (opts.search) {
    const escaped = opts.search.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    clauses.push(`name contains '${escaped}'`)
  }

  const orderBy =
    opts.sort === 'name'
      ? 'folder, name'
      : opts.sort === 'size'
        ? 'folder, size desc'
        : opts.sort === 'oldest'
          ? 'folder, modifiedTime asc'
          : 'folder, modifiedTime desc'

  const fields = opts.includeWebViewLink
    ? 'nextPageToken, files(id,name,mimeType,size,webViewLink,thumbnailLink,parents,createdTime,modifiedTime)'
    : 'nextPageToken, files(id,name,mimeType,size,parents,createdTime,modifiedTime)'

  const q = new URLSearchParams({
    fields,
    pageSize: '200',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    q: clauses.join(' and '),
    orderBy,
  })
  if (opts.pageToken) q.set('pageToken', opts.pageToken)

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${q.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    throw new Error(`Gagal memuat isi folder Drive (status ${res.status}).`)
  }
  const data = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string }

  let files = data.files ?? []
  if (opts.type === 'videos') files = files.filter((f) => isVideoMime(f.mimeType))
  else if (opts.type === 'images') files = files.filter((f) => isImageMime(f.mimeType))
  else if (opts.type === 'folders') {
    files = files.filter((f) => f.mimeType === 'application/vnd.google-apps.folder')
  }

  return { items: files, nextPageToken: data.nextPageToken ?? null }
}
