import { getSettings, updateSetting } from './db'
import type { DriveFile, Env } from './types'

const GDRIVE_API = 'https://www.googleapis.com'
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'

export class NotFoundError extends Error {
  constructor(message = 'Item tidak ditemukan atau berada di luar folder utama.') {
    super(message)
    this.name = 'NotFoundError'
  }
}

export function buildOAuthConsentUrl(env: Env): string {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_REDIRECT_URI) {
    throw new Error('GOOGLE_CLIENT_ID atau GOOGLE_REDIRECT_URI belum dikonfigurasi.')
  }
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: GOOGLE_DRIVE_SCOPE,
  })
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

export async function exchangeCodeForTokens(
  env: Env,
  code: string,
): Promise<{ access_token: string; refresh_token: string; expires_at: number }> {
  const body = new URLSearchParams({
    code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    grant_type: 'authorization_code',
  })
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!res.ok) {
    const detail = await res.text()
    throw new Error(`Gagal menukar kode otorisasi Google: ${detail}`)
  }
  const data = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? '',
    expires_at: Date.now() + data.expires_in * 1000,
  }
}

async function refreshAccessToken(
  env: Env,
  refreshToken: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  })
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (res.status === 400) {
    throw new Error(
      'Otorisasi Google Drive telah kedaluwarsa. Silakan hubungkan ulang akun di halaman Pengaturan.',
    )
  }
  if (!res.ok) {
    throw new Error('Gagal memperbarui token Google Drive.')
  }
  const data = (await res.json()) as { access_token: string; expires_in: number }
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  }
}

export async function getValidAccessToken(env: Env): Promise<string> {
  const settings = await getSettings(env.DB)
  if (!settings.google_refresh_token) {
    throw new Error(
      'Akun Google Drive belum terhubung. Silakan hubungkan akun di halaman Pengaturan.',
    )
  }

  const expiresAt = settings.google_token_expires_at
    ? new Date(settings.google_token_expires_at).getTime()
    : 0

  if (settings.google_access_token && Date.now() + 90_000 < expiresAt) {
    return settings.google_access_token
  }

  const refreshed = await refreshAccessToken(env, settings.google_refresh_token)
  await updateSetting(env.DB, 'google_access_token', refreshed.accessToken)
  await updateSetting(env.DB, 'google_token_expires_at', new Date(refreshed.expiresAt).toISOString())
  return refreshed.accessToken
}

export async function driveGetFileMeta(
  accessToken: string,
  fileId: string,
  fields = 'id,name,mimeType,size,webViewLink,parents,thumbnailLink',
): Promise<DriveFile | null> {
  const res = await fetch(
    `${GDRIVE_API}/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )
  if (res.status === 404) return null
  if (!res.ok) {
    throw new Error(`Gagal memuat metadata file Drive (status ${res.status}).`)
  }
  return (await res.json()) as DriveFile
}

const MAX_DEPTH = 12

/** Verifies itemId lives inside rootFolderId and returns target item's metadata. */
export async function assertWithinRoot(
  accessToken: string,
  itemId: string,
  rootFolderId: string,
): Promise<DriveFile> {
  if (!rootFolderId) {
    throw new Error('Folder utama Google Drive belum dikonfigurasi di Pengaturan.')
  }
  if (itemId === rootFolderId) {
    const meta = await driveGetFileMeta(accessToken, itemId)
    if (!meta) throw new NotFoundError()
    return meta
  }

  let currentId: string | undefined = itemId
  const seen = new Set<string>([itemId])
  let targetMeta: DriveFile | null = null

  for (let depth = 0; depth < MAX_DEPTH && currentId; depth++) {
    const current = await driveGetFileMeta(accessToken, currentId)
    if (!current) throw new NotFoundError()
    if (depth === 0) targetMeta = current
    if (currentId === rootFolderId) {
      return targetMeta!
    }
    const parents = current.parents ?? []
    currentId = parents[0]
    if (currentId && seen.has(currentId)) {
      throw new NotFoundError('Siklus struktur folder terdeteksi.')
    }
    if (currentId) seen.add(currentId)
  }

  throw new NotFoundError()
}

export async function isWithinAnyFolder(
  accessToken: string,
  itemId: string,
  allowedParents: Set<string>,
  rootId: string,
): Promise<boolean> {
  let currentId: string | undefined = itemId
  const seen = new Set<string>()
  for (let depth = 0; depth < MAX_DEPTH && currentId; depth++) {
    if (allowedParents.has(currentId)) return true
    if (currentId === rootId || seen.has(currentId)) return false
    seen.add(currentId)
    const meta = await driveGetFileMeta(accessToken, currentId, 'parents')
    if (!meta) return false
    currentId = meta.parents?.[0]
  }
  return false
}

export async function isDescendant(
  token: string,
  candidateId: string,
  ancestorId: string,
): Promise<boolean> {
  let currentId: string | undefined = candidateId
  const seen = new Set<string>()
  for (let depth = 0; depth < MAX_DEPTH && currentId; depth++) {
    if (currentId === ancestorId) return true
    if (seen.has(currentId)) return false
    seen.add(currentId)
    const meta = await driveGetFileMeta(token, currentId, 'parents')
    if (!meta) return false
    currentId = meta.parents?.[0]
  }
  return false
}

export async function listChildren(token: string, folderId: string): Promise<DriveFile[]> {
  const res = await fetch(
    `${GDRIVE_API}/drive/v3/files?q=${encodeURIComponent(`'${folderId}' in parents and trashed = false`)}&fields=files(id,mimeType)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  if (!res.ok) return []
  const data = (await res.json()) as { files?: DriveFile[] }
  return data.files ?? []
}

export function fileExtension(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

export function isVideoMime(mime: string): boolean {
  return mime.startsWith('video/')
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/')
}

export function slugify(input: string | undefined, fallback: string): string {
  const base = (input || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return base || `sesi-${crypto.randomUUID().slice(0, 8)}`
}

export function mimeFromExtension(ext: string): string {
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
  }
  return map[ext] ?? 'application/octet-stream'
}
