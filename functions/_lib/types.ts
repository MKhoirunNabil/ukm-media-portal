/** Minimal Cloudflare D1 & Pages Function runtime types (zero extra deps). */

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>
  run(): Promise<{ success: boolean; meta: Record<string, unknown> }>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
}

export interface Env {
  DB: D1Database
  ADMIN_EMAIL: string
  ADMIN_PASSWORD: string
  JWT_SECRET: string
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  GOOGLE_REDIRECT_URI: string
  ALLOWED_ORIGIN?: string
}

export interface EventContext {
  request: Request
  env: Env
  params: Record<string, string | string[]>
  next: () => Promise<Response>
}

export interface Settings {
  google_access_token: string | null
  google_refresh_token: string | null
  google_token_expires_at: string | null
  drive_root_folder_id: string
  upload_code: string
  upload_enabled: string
  gallery_enabled: string
  gallery_allow_download: string
  max_file_size_mb: string
  allowed_extensions: string
}

export interface DriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  webViewLink?: string
  parents?: string[]
  thumbnailLink?: string
  createdTime?: string
  modifiedTime?: string
}
