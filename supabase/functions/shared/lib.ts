/**
 * Shared helpers for UKM Event Media Edge Functions.
 * Used by google-oauth, upload-session, upload-complete, and admin-media.
 */

// ---------------------------------------------------------------------------
// Environment / constants
// ---------------------------------------------------------------------------

const GDRIVE_API = 'https://www.googleapis.com';

export interface EdgeEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ALLOWED_ORIGIN: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REDIRECT_URI: string;
}

export function getEnv(): EdgeEnv {
  const required = [
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'ALLOWED_ORIGIN',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_REDIRECT_URI',
  ] as const;
  for (const key of required) {
    if (!Deno.env.get(key)) {
      throw new Error(`Edge function environment variable ${key} is not configured.`);
    }
  }
  return {
    SUPABASE_URL: Deno.env.get('SUPABASE_URL')!,
    SUPABASE_SERVICE_ROLE_KEY: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    ALLOWED_ORIGIN: Deno.env.get('ALLOWED_ORIGIN')!,
    GOOGLE_CLIENT_ID: Deno.env.get('GOOGLE_CLIENT_ID')!,
    GOOGLE_CLIENT_SECRET: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
    GOOGLE_REDIRECT_URI: Deno.env.get('GOOGLE_REDIRECT_URI')!,
  };
}

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

/**
 * ALLOWED_ORIGIN mendukung daftar origin dipisah koma, mis:
 *   https://media.ukmpk.web.id,http://localhost:5173
 * Origin yang meminta akan dicek; jika cocok, header Access-Control-Allow-Origin
 * dikembalikan sebagai origin tersebut (bukan nilai pertama).
 */
export function getAllowedOrigins(): string[] {
  const raw = Deno.env.get('ALLOWED_ORIGIN') ?? '*';
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

export function getAllowedOrigin(): string {
  return getAllowedOrigins()[0] ?? '*';
}

function resolveCorsOrigin(req: Request): string {
  const origins = getAllowedOrigins();
  if (origins.includes('*')) return '*';
  const reqOrigin = req.headers.get('Origin');
  if (reqOrigin && origins.includes(reqOrigin)) return reqOrigin;
  return origins[0] ?? '*';
}

/** Origin yang diizinkan dan sesuai dengan request (dipakai untuk redirect). */
export function getRequestOrigin(req: Request): string {
  return resolveCorsOrigin(req);
}

export function cors(req: Request, res: Response): Response {
  res.headers.set('Access-Control-Allow-Origin', resolveCorsOrigin(req));
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, apikey, Range, X-Requested-With, X-Gallery-Token',
  );
  res.headers.set('Access-Control-Max-Age', '86400');
  return res;
}

export function corsOptions(req: Request): Response {
  // 204 adalah null body status — body harus null, bukan string kosong.
  return cors(req, new Response(null, { status: 204 }));
}

export function redirect(req: Request, location: string): Response {
  return cors(
    req,
    new Response(null, {
      status: 303,
      headers: { Location: location },
    }),
  )
}

// ---------------------------------------------------------------------------
// JSON responses
// ---------------------------------------------------------------------------

export function json(
  req: Request,
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return cors(
    req,
    new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...headers,
      },
    }),
  );
}

export function errorResponse(req: Request, message: string, status: number): Response {
  return json(req, { error: message }, status);
}

// ---------------------------------------------------------------------------
// Supabase admin client (service role — bypasses RLS)
// ---------------------------------------------------------------------------

export async function getSupabaseAdmin() {
  const { createClient } = await import(
    'https://esm.sh/@supabase/supabase-js@2.45.4'
  );
  const env = getEnv();
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// ---------------------------------------------------------------------------
// Settings helpers
// ---------------------------------------------------------------------------

export type Settings = {
  google_access_token: string | null;
  google_refresh_token: string | null;
  google_token_expires_at: string | null;
  drive_root_folder_id: string;
  upload_code: string;
  upload_enabled: string;
  max_file_size_mb: string;
  allowed_extensions: string;
  gallery_enabled: string;
  gallery_allow_download: string;
};

const SETTING_KEYS = [
  'google_access_token',
  'google_refresh_token',
  'google_token_expires_at',
  'drive_root_folder_id',
  'upload_code',
  'upload_enabled',
  'max_file_size_mb',
  'allowed_extensions',
  'gallery_enabled',
  'gallery_allow_download',
] as const;

export function extractDriveFolderId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];
  const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch) return idMatch[1];
  return trimmed;
}

export async function getSettings(): Promise<Settings> {
  const supabase = await getSupabaseAdmin();
  const { data, error } = await supabase
    .from('settings')
    .select('key, value')
    .in('key', SETTING_KEYS);
  if (error) throw new Error(`Gagal memuat pengaturan: ${error.message}`);

  const map = new Map((data ?? []).map((r) => [r.key, r.value]));
  return {
    google_access_token: map.get('google_access_token'),
    google_refresh_token: map.get('google_refresh_token'),
    google_token_expires_at: map.get('google_token_expires_at'),
    drive_root_folder_id: extractDriveFolderId(map.get('drive_root_folder_id') ?? ''),
    upload_code: map.get('upload_code') ?? '',
    upload_enabled: map.get('upload_enabled') ?? 'false',
    max_file_size_mb: map.get('max_file_size_mb') ?? '10240',
    allowed_extensions: map.get('allowed_extensions') ?? 'mp4,mov,mkv,webm,avi,m4v,jpg,jpeg,png,webp,gif',
    gallery_enabled: map.get('gallery_enabled') ?? 'false',
    gallery_allow_download: map.get('gallery_allow_download') ?? 'false',
  };
}

export async function updateSetting(key: string, value: string): Promise<void> {
  const supabase = await getSupabaseAdmin();
  const { error } = await supabase.from('settings').upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw new Error(`Gagal menyimpan pengaturan ${key}: ${error.message}`);
}

// ---------------------------------------------------------------------------
// Google OAuth / token refresh
// ---------------------------------------------------------------------------

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

export function buildOAuthConsentUrl(): string {
  const env = getEnv();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    scope: GOOGLE_DRIVE_SCOPE,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export interface GoogleTokens {
  access_token: string;
  refresh_token: string;
  expires_at: number; // epoch ms
}

export async function exchangeCodeForTokens(code: string): Promise<GoogleTokens> {
  const env = getEnv();
  const body = new URLSearchParams({
    code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    grant_type: 'authorization_code',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Gagal menukar kode otorisasi Google: ${detail}`);
  }
  const data = await res.json();
  return {
    access_token: data.access_token as string,
    refresh_token: (data.refresh_token as string) ?? '',
    expires_at: Date.now() + (data.expires_in as number) * 1000,
  };
}

export async function refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresAt: number }> {
  const env = getEnv();
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (res.status === 400) {
    const detail = await res.text();
    throw new Error(
      `Otorisasi Google Drive telah kedaluwarsa. Silakan hubungkan ulang akun di halaman Pengaturan. (${detail})`,
    );
  }
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Gagal memperbarui token Google Drive: ${detail}`);
  }
  const data = await res.json();
  return {
    accessToken: data.access_token as string,
    expiresAt: Date.now() + (data.expires_in as number) * 1000,
  };
}

/**
 * Returns a valid Google Drive access token, refreshing automatically when
 * now + 90s >= expires_at. Throws the actionable Indonesian error when the
 * refresh fails with invalid_grant / invalid_client.
 */
export async function getValidAccessToken(): Promise<string> {
  const settings = await getSettings();
  if (!settings.google_refresh_token) {
    throw new Error(
      'Akun Google Drive belum terhubung. Silakan hubungkan akun di halaman Pengaturan.',
    );
  }

  const expiresAt = settings.google_token_expires_at
    ? new Date(settings.google_token_expires_at).getTime()
    : 0;

  if (settings.google_access_token && Date.now() + 90_000 < expiresAt) {
    return settings.google_access_token;
  }

  const refreshed = await refreshAccessToken(settings.google_refresh_token);
  await updateSetting('google_access_token', refreshed.accessToken);
  await updateSetting('google_token_expires_at', new Date(refreshed.expiresAt).toISOString());
  return refreshed.accessToken;
}

// ---------------------------------------------------------------------------
// Google Drive helpers
// ---------------------------------------------------------------------------

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  webViewLink?: string;
  parents?: string[];
  thumbnailLink?: string;
}

export async function driveGetFileMeta(accessToken: string, fileId: string, fields = 'id,name,mimeType,size,webViewLink,parents,thumbnailLink'): Promise<DriveFile> {
  const res = await fetch(
    `${GDRIVE_API}/drive/v3/files/${encodeURIComponent(fileId)}?fields=${fields}&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (res.status === 404) return null as unknown as DriveFile;
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Gagal memuat data file Drive: ${detail}`);
  }
  return (await res.json()) as DriveFile;
}

/**
 * Root containment security guard.
 * Walks the `parents` chain (max depth 12) and verifies the item resides
 * inside `drive_root_folder_id`. Returns the file metadata, or throws a
 * NotFoundError when outside the root.
 */
export class NotFoundError extends Error {
  constructor(message = 'Item tidak ditemukan atau berada di luar folder utama.') {
    super(message);
    this.name = 'NotFoundError';
  }
}

const MAX_DEPTH = 12;

export async function assertWithinRoot(accessToken: string, itemId: string, rootFolderId: string): Promise<DriveFile> {
  if (!rootFolderId) {
    throw new Error('Folder utama Google Drive belum dikonfigurasi di Pengaturan.');
  }
  if (itemId === rootFolderId) {
    return driveGetFileMeta(accessToken, itemId, 'id,name,mimeType,size,webViewLink,parents,thumbnailLink');
  }

  // Walk parents chain upward, preserving the target item's metadata (depth 0).
  let currentId: string | undefined = itemId;
  const seen = new Set<string>([itemId]);
  let targetMeta: DriveFile | null = null;

  for (let depth = 0; depth < MAX_DEPTH && currentId; depth++) {
    const current = await driveGetFileMeta(accessToken, currentId);
    if (!current) throw new NotFoundError();
    if (depth === 0) targetMeta = current;
    if (currentId === rootFolderId) {
      return targetMeta!;
    }
    const parents = current.parents ?? [];
    currentId = parents[0];
    if (currentId && seen.has(currentId)) {
      // Cycle — treat as outside root.
      throw new NotFoundError('Siklus struktur folder terdeteksi.');
    }
    if (currentId) seen.add(currentId);
  }

  throw new NotFoundError();
}

export function fileExtension(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function isVideoMime(mime: string): boolean {
  return mime.startsWith('video/');
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

// ---------------------------------------------------------------------------
// Supabase auth verification (for admin-media)
// ---------------------------------------------------------------------------

/**
 * Verifies a Supabase JWT from the Authorization header and returns the user id.
 * Returns null when the request is unauthenticated.
 */
export async function verifySupabaseJwt(authHeader: string | null): Promise<string | null> {
  if (!authHeader) return null;
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
  if (!token) return null;

  const env = getEnv();
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data?.id ?? null;
}

// ---------------------------------------------------------------------------
// Signed gallery session tokens (HMAC-SHA256)
// ---------------------------------------------------------------------------

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function getGalleryHmacKey(): Promise<CryptoKey> {
  const env = getEnv();
  const secret = Deno.env.get('GALLERY_TOKEN_SECRET') || env.SUPABASE_SERVICE_ROLE_KEY;
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`ukm-gallery:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/**
 * Menerbitkan token sesi galeri sementara (default 2 jam) yang terikat pada
 * hash `upload_code` saat ini. Jika admin mengganti kode akses, semua token
 * lama otomatis tidak berlaku.
 */
export async function signGalleryToken(
  uploadCode: string,
  ttlSeconds = 7200,
): Promise<{ token: string; expiresAt: string }> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const h = (await sha256Hex(uploadCode.trim())).slice(0, 16);
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ exp, h })));
  const key = await getGalleryHmacKey();
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return {
    token: `${payload}.${toBase64Url(new Uint8Array(sig))}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export async function verifyGalleryToken(
  token: string | null,
  currentUploadCode: string,
): Promise<boolean> {
  if (!token || !currentUploadCode.trim()) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  try {
    const key = await getGalleryHmacKey();
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      fromBase64Url(sigB64),
      new TextEncoder().encode(payloadB64),
    );
    if (!ok) return false;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as {
      exp?: number;
      h?: string;
    };
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return false;
    const expectedH = (await sha256Hex(currentUploadCode.trim())).slice(0, 16);
    return payload.h === expectedH;
  } catch {
    return false;
  }
}
