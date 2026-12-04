/**
 * API client — thin wrapper around the Supabase Edge Functions.
 * All requests carry CORS-friendly JSON and propagate error messages from
 * the functions (which are written in Bahasa Indonesia).
 */

import { supabase } from './supabase'
import { getAuthToken } from './authToken'
import type {
  AdminSettings,
  ListMediaResponse,
  UploadSessionResponse,
  UploadReceipt,
} from './types'

/**
 * Base URL untuk memanggil Supabase Edge Functions.
 *
 * PENTING: Edge Functions harus dipanggil ke **Supabase origin**
 * (`https://xxx.supabase.co/functions/...`), bukan ke origin Cloudflare Pages.
 * Jika dipanggil ke origin Pages, request akan ditangkap oleh `_redirects`
 * (`/* /index.html 200`) dan kembalikan HTML — bukan JSON fungsi.
 */
function apiBase(): string {
  const base = (import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '')
  if (!base) {
    throw new ApiError(
      'VITE_SUPABASE_URL belum dikonfigurasi. Tambahkan variabel lingkungan di Cloudflare Pages.',
      500,
    )
  }
  return base
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function callFunction<T>(
  functionName: string,
  path: string,
  init: RequestInit = {},
  withAuth = false,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    // Supabase Edge Functions gateway WAJIB menerima header `apikey`
    // (anon key) pada setiap request ke /functions/*. Tanpa ini,
    // gateway menolak dengan 401 "No API key found in request".
    apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
    ...(init.headers as Record<string, string> | undefined),
  }
  if (withAuth) {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) {
      throw new ApiError('Sesi admin tidak valid. Silakan masuk kembali.', 401)
    }
    headers.Authorization = `Bearer ${token}`
  }

  const res = await fetch(`${apiBase()}/functions/${functionName}${path}`, {
    ...init,
    headers,
  })

  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }

  if (!res.ok) {
    const message =
      (data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Permintaan gagal (status ${res.status})`)
    throw new ApiError(message, res.status)
  }
  // Respons kosong/null berarti fungsi tidak deployed dengan benar
  // (mis. Pages mengembalikan index.html). Jangan kembalikan null —
  // itu menyebabkan crash "Cannot read properties of null".
  if (data === null) {
    throw new ApiError(
      'Respons dari fungsi edge kosong. Pastikan fungsi sudah deployed dengan benar di Supabase.',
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
  return callFunction<UploadSessionResponse>(
    'upload-session',
    '/',
    { method: 'POST', body: JSON.stringify(payload) },
    false,
  )
}

export async function completeUpload(payload: {
  session_identifier: string
  drive_file_id?: string
}): Promise<{ status: string; receipt?: UploadReceipt }> {
  return callFunction('upload-complete', '/', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function fetchActiveCollections() {
  const { data, error } = await supabase
    .from('collections')
    .select('id, name, slug')
    .eq('is_active', true)
    .order('created_at', { ascending: true })
  if (error) {
    throw new ApiError(
      error.message || 'Gagal memuat sesi acara. Periksa konfigurasi Supabase.',
      0,
    )
  }
  return (data ?? []) as { id: string; name: string; slug: string }[]
}

export async function fetchPublicSettings() {
  // upload_enabled / allowed_extensions / max_file_size_mb are needed to
  // render the public form; they are intentionally non-sensitive.
  const { data, error } = await supabase.rpc('get_public_settings')
  if (error) throw new ApiError(error.message || 'Gagal memuat konfigurasi upload.', 0)
  return data as {
    upload_enabled: boolean
    allowed_extensions: string
    max_file_size_mb: number
  }
}

// ---------------------------------------------------------------------------
// Admin endpoints
// ---------------------------------------------------------------------------

export async function getAdminSettings(): Promise<AdminSettings> {
  return callFunction<AdminSettings>('admin-settings', '/', {}, true)
}

export async function saveAdminSettings(
  payload: Partial<AdminSettings>,
): Promise<Partial<AdminSettings>> {
  return callFunction<Partial<AdminSettings>>('admin-settings', '/', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, true)
}

export async function getOAuthConnectUrl(): Promise<{ url: string }> {
  return callFunction<{ url: string }>('google-oauth', '/connect', {}, true)
}

export async function getOAuthCallback() {
  return callFunction<{ connected: boolean; expires_at?: string; has_root_folder: boolean }>(
    'google-oauth',
    '/callback',
    {},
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
  return callFunction<ListMediaResponse>(
    'admin-media',
    `/list?${q.toString()}`,
    {},
    true,
  )
}

/**
 * Media URLs untuk <video src> / <img src>. Tag media tidak bisa
 * mengirim header Authorization, jadi apikey dan token disampaikan
 * sebagai query param (Supabase gateway menerima `apikey` via url param;
 * fungsi admin-media menerima token via `?token=` untuk stream/thumb).
 */
function mediaUrl(path: string): string {
  const params = new URLSearchParams({
    apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
  })
  const token = getAuthToken()
  if (token) params.set('token', token)
  return `${apiBase()}/functions/admin-media${path}?${params.toString()}`
}

export function adminStreamUrl(fileId: string): string {
  return mediaUrl(`/stream/${encodeURIComponent(fileId)}`)
}

export function adminThumbUrl(fileId: string): string {
  return mediaUrl(`/thumb/${encodeURIComponent(fileId)}`)
}

export async function createFolder(name: string, slug?: string, collectionId?: string) {
  return callFunction('admin-media', '/folder', {
    method: 'POST',
    body: JSON.stringify({ name, slug, collection_id: collectionId }),
  }, true)
}

export async function renameItem(itemId: string, newName: string) {
  return callFunction('admin-media', '/rename', {
    method: 'PATCH',
    body: JSON.stringify({ itemId, newName }),
  }, true)
}

export async function moveItem(itemId: string, targetFolderId: string) {
  return callFunction('admin-media', '/move', {
    method: 'PATCH',
    body: JSON.stringify({ itemId, targetFolderId }),
  }, true)
}

export async function deleteItem(itemId: string) {
  return callFunction('admin-media', '/item', {
    method: 'DELETE',
    body: JSON.stringify({ itemId, confirm: 'DELETE' }),
  }, true)
}

export async function listCollectionsAdmin() {
  const { data, error } = await supabase
    .from('collections')
    .select('id, name, slug, drive_folder_id, is_active, created_at')
    .order('created_at', { ascending: false })
  if (error) throw new ApiError(error.message || 'Gagal memuat sesi acara.', 0)
  return (data ?? []) as Array<{
    id: string
    name: string
    slug: string
    drive_folder_id: string | null
    is_active: boolean
    created_at: string
  }>
}

export async function setCollectionActive(id: string, isActive: boolean) {
  const { error } = await supabase
    .from('collections')
    .update({ is_active: isActive })
    .eq('id', id)
  if (error) throw new ApiError(error.message || 'Gagal mengubah status sesi.', 0)
}
