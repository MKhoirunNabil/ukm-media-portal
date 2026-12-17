import type { D1Database, Settings } from './types'

export function extractDriveFolderId(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/)
  if (folderMatch) return folderMatch[1]
  const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/)
  if (idMatch) return idMatch[1]
  return trimmed
}

export async function getSettings(db: D1Database): Promise<Settings> {
  const { results } = await db
    .prepare('SELECT key, value FROM settings')
    .all<{ key: string; value: string | null }>()

  const map = new Map((results ?? []).map((r) => [r.key, r.value]))
  return {
    google_access_token: map.get('google_access_token') ?? null,
    google_refresh_token: map.get('google_refresh_token') ?? null,
    google_token_expires_at: map.get('google_token_expires_at') ?? null,
    drive_root_folder_id: extractDriveFolderId(map.get('drive_root_folder_id') ?? ''),
    upload_code: map.get('upload_code') ?? '',
    upload_enabled: map.get('upload_enabled') ?? 'false',
    gallery_enabled: map.get('gallery_enabled') ?? 'false',
    gallery_allow_download: map.get('gallery_allow_download') ?? 'false',
    max_file_size_mb: map.get('max_file_size_mb') ?? '10240',
    allowed_extensions:
      map.get('allowed_extensions') ?? 'mp4,mov,mkv,webm,avi,m4v,jpg,jpeg,png,webp,gif',
  }
}

export async function updateSetting(
  db: D1Database,
  key: string,
  value: string | null,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, value, new Date().toISOString())
    .run()
}

export interface CollectionDbRow {
  id: string
  name: string
  slug: string
  drive_folder_id: string | null
  is_active: number
  created_at: string
}

export async function listActiveCollections(db: D1Database): Promise<CollectionDbRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, slug, drive_folder_id, is_active, created_at
       FROM collections
       WHERE is_active = 1
       ORDER BY created_at ASC`,
    )
    .all<CollectionDbRow>()
  return results ?? []
}

export async function listAllCollections(db: D1Database): Promise<CollectionDbRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, slug, drive_folder_id, is_active, created_at
       FROM collections
       ORDER BY created_at DESC`,
    )
    .all<CollectionDbRow>()
  return results ?? []
}
