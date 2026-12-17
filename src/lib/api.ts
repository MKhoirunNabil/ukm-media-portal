/**
 * API client — berkomunikasi dengan Cloudflare Pages Functions (`/api/*`)
 * pada origin yang sama (tanpa Supabase, tanpa batas egress).
 */

import { clearAuthToken, getAuthToken, setAuthToken } from './authToken'
import type {
  AdminSettings,
  ListMediaResponse,
  UploadSessionResponse,
  UploadReceipt,
} from './types'

function apiBase(): string {
  const override = (import.meta.env.VITE_API_BASE ?? '').trim()
  return override ? override.replace(/\/+$/, '') : ''
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function callApi<T>(
  path: string,
  init: RequestInit = {},
  withAuth = false,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  }
  if (withAuth) {
    const token = getAuthToken()
    if (!token) {
      throw new ApiError('Sesi admin tidak valid. Silakan masuk kembali.', 401)
    }
    headers.Authorization = `Bearer ${token}`
  }

  const url = `${apiBase()}/api${path}`

  let res: Response
  try {
    res = await fetch(url, { ...init, headers })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new ApiError(`Koneksi ke server gagal: ${msg}`, 0)
  }

  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }

  if (!res.ok) {
    if (res.status === 401 && withAuth) {
      clearAuthToken()
    }
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Permintaan gagal (status ${res.status})`
    throw new ApiError(message, res.status)
  }

  if (data === null) {
    throw new ApiError(
      'Respons server kosong. Pastikan Cloudflare Pages Functions & D1 sudah aktif.',
      502,
    )
  }
  return data as T
}

// ---------------------------------------------------------------------------
// Public endpoints
// ---------------------------------------------------------------------------

export async function createUploadSession(payload: {
  code: string
  collection_id: string
  filename: string
  mime_type: string
  file_size: number
  uploader_name?: string
}): Promise<UploadSessionResponse> {
  return callApi<UploadSessionResponse>(
    '/upload/session',
    { method: 'POST', body: JSON.stringify(payload) },
    false,
  )
}

export async function completeUpload(payload: {
  session_identifier: string
  drive_file_id?: string
}): Promise<{ status: string; receipt?: UploadReceipt }> {
  return callApi('/upload/complete', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function fetchActiveCollections() {
  return callApi<{ id: string; name: string; slug: string }[]>('/public/collections')
}

export async function fetchPublicSettings() {
  const d = await callApi<
    Partial<{
      upload_enabled: boolean
      allowed_extensions: string
      max_file_size_mb: number
      gallery_enabled: boolean
      gallery_allow_download: boolean
    }>
  >('/public/settings')

  return {
    upload_enabled: d.upload_enabled ?? true,
    allowed_extensions:
      d.allowed_extensions ?? 'mp4,mov,mkv,webm,avi,m4v,jpg,jpeg,png,webp,gif',
    max_file_size_mb: Number(d.max_file_size_mb) || 10240,
    gallery_enabled: d.gallery_enabled ?? false,
    gallery_allow_download: d.gallery_allow_download ?? false,
  }
}

// ---------------------------------------------------------------------------
// Public gallery endpoints (read-only, gated by shared access code)
// ---------------------------------------------------------------------------

export async function authenticatePublicGallery(code: string): Promise<{
  token: string
  expires_at: string
  allow_download: boolean
}> {
  return callApi(
    '/public-media/auth',
    { method: 'POST', body: JSON.stringify({ code }) },
    false,
  )
}

export async function getPublicMediaList(
  galleryToken: string,
  params: {
    folderId?: string
    search?: string
    type?: string
    sort?: string
    pageToken?: string
  },
): Promise<ListMediaResponse & { allow_download: boolean }> {
  const q = new URLSearchParams()
  if (params.folderId) q.set('folderId', params.folderId)
  if (params.search) q.set('search', params.search)
  if (params.type) q.set('type', params.type)
  if (params.sort) q.set('sort', params.sort)
  if (params.pageToken) q.set('pageToken', params.pageToken)
  const query = q.toString()
  return callApi<ListMediaResponse & { allow_download: boolean }>(
    `/public-media/list${query ? `?${query}` : ''}`,
    { headers: { 'X-Gallery-Token': galleryToken } },
    false,
  )
}

export function publicStreamUrl(fileId: string, galleryToken: string, download = false): string {
  const params = new URLSearchParams({ token: galleryToken })
  if (download) params.set('download', '1')
  return `${apiBase()}/api/public-media/stream/${encodeURIComponent(fileId)}?${params.toString()}`
}

export function publicThumbUrl(fileId: string, galleryToken: string): string {
  const params = new URLSearchParams({ token: galleryToken })
  return `${apiBase()}/api/public-media/thumb/${encodeURIComponent(fileId)}?${params.toString()}`
}

// ---------------------------------------------------------------------------
// Admin Auth
// ---------------------------------------------------------------------------

export async function adminLogin(email: string, password: string): Promise<void> {
  const res = await callApi<{ token: string; email: string; expires_at: string }>(
    '/auth/login',
    { method: 'POST', body: JSON.stringify({ email, password }) },
    false,
  )
  setAuthToken(res.token)
}

export async function checkAdminSession(): Promise<boolean> {
  if (!getAuthToken()) return false
  try {
    const res = await callApi<{ authenticated: boolean }>('/auth/me', {}, true)
    return Boolean(res.authenticated)
  } catch {
    return false
  }
}

export function adminLogout(): void {
  clearAuthToken()
}

// ---------------------------------------------------------------------------
// Admin endpoints
// ---------------------------------------------------------------------------

export async function getAdminSettings(): Promise<AdminSettings> {
  return callApi<AdminSettings>('/admin/settings', {}, true)
}

export async function saveAdminSettings(
  payload: Partial<AdminSettings>,
): Promise<Partial<AdminSettings>> {
  return callApi<Partial<AdminSettings>>(
    '/admin/settings',
    { method: 'POST', body: JSON.stringify(payload) },
    true,
  )
}

export async function getOAuthConnectUrl(): Promise<{ url: string }> {
  return callApi<{ url: string }>('/admin/google-oauth/connect', {}, true)
}

export async function completeOAuthCallback(code: string) {
  return callApi<{ connected: boolean; expires_at?: string; has_root_folder: boolean }>(
    '/admin/google-oauth/callback',
    { method: 'POST', body: JSON.stringify({ code }) },
    true,
  )
}

export function getAdminMediaList(params: {
  folderId: string
  search?: string
  type?: string
  sort?: string
  pageToken?: string
}): Promise<ListMediaResponse> {
  const q = new URLSearchParams({ folderId: params.folderId })
  if (params.search) q.set('search', params.search)
  if (params.type) q.set('type', params.type)
  if (params.sort) q.set('sort', params.sort)
  if (params.pageToken) q.set('pageToken', params.pageToken)
  return callApi<ListMediaResponse>(`/admin/media/list?${q.toString()}`, {}, true)
}

export function adminStreamUrl(fileId: string, download = false): string {
  const params = new URLSearchParams()
  const token = getAuthToken()
  if (token) params.set('token', token)
  if (download) params.set('download', '1')
  return `${apiBase()}/api/admin/media/stream/${encodeURIComponent(fileId)}?${params.toString()}`
}

export function adminThumbUrl(fileId: string): string {
  const params = new URLSearchParams()
  const token = getAuthToken()
  if (token) params.set('token', token)
  return `${apiBase()}/api/admin/media/thumb/${encodeURIComponent(fileId)}?${params.toString()}`
}

export async function createFolder(name: string, slug?: string, collectionId?: string) {
  return callApi(
    '/admin/media/folder',
    { method: 'POST', body: JSON.stringify({ name, slug, collection_id: collectionId }) },
    true,
  )
}

export async function renameItem(itemId: string, newName: string) {
  return callApi(
    '/admin/media/rename',
    { method: 'PATCH', body: JSON.stringify({ itemId, newName }) },
    true,
  )
}

export async function moveItem(itemId: string, targetFolderId: string) {
  return callApi(
    '/admin/media/move',
    { method: 'PATCH', body: JSON.stringify({ itemId, targetFolderId }) },
    true,
  )
}

export async function deleteItem(itemId: string) {
  return callApi(
    '/admin/media/item',
    { method: 'DELETE', body: JSON.stringify({ itemId, confirm: 'DELETE' }) },
    true,
  )
}

export async function listCollectionsAdmin() {
  return callApi<
    Array<{
      id: string
      name: string
      slug: string
      drive_folder_id: string | null
      is_active: boolean
      created_at: string
    }>
  >('/admin/collections', {}, true)
}

export async function setCollectionActive(id: string, isActive: boolean) {
  await callApi(
    `/admin/collections/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify({ is_active: isActive }) },
    true,
  )
}

export async function renameCollection(
  id: string,
  newName: string,
  driveFolderId: string | null,
) {
  const trimmed = newName.trim()
  if (driveFolderId) {
    await renameItem(driveFolderId, trimmed)
  }
  await callApi(
    `/admin/collections/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify({ name: trimmed }) },
    true,
  )
}

export async function deleteCollection(id: string, driveFolderId: string | null) {
  if (driveFolderId) {
    try {
      await deleteItem(driveFolderId)
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) {
        throw err
      }
    }
  }
  await callApi(`/admin/collections/${encodeURIComponent(id)}`, { method: 'DELETE' }, true)
}
