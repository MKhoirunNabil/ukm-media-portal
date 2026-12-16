/** Shared types for the UKM Event Media Portal. */

export interface Collection {
  id: string
  name: string
  slug: string
}

export interface UploadSessionResponse {
  session_identifier: string
  upload_url: string
  chunk_size: number
}

export type MediaItemKind = 'file' | 'folder'

export interface MediaItem {
  id: string
  name: string
  mimeType: string
  size?: string
  webViewLink?: string
  thumbnailLink?: string
  parents?: string[]
  createdTime?: string
  modifiedTime?: string
  kind: MediaItemKind
  isVideo: boolean
  isImage: boolean
}

export interface ListMediaResponse {
  items: MediaItem[]
  next_page_token: string | null
}

export interface UploadReceipt {
  drive_file_id: string
  name: string
  mime_type: string
  size: string
  web_view_link: string
}

export type UploadStatus = 'queued' | 'uploading' | 'paused' | 'completed' | 'failed'

export interface UploadProgress {
  id: string
  filename: string
  size: number
  sent: number
  percent: number
  status: UploadStatus
  message?: string
  receipt?: UploadReceipt
}

export interface AdminSettings {
  google_connected: boolean
  google_email?: string
  google_expires_at?: string
  drive_root_folder_id: string
  upload_code: string
  upload_enabled: boolean
  max_file_size_mb: string
  allowed_extensions: string
  gallery_enabled: boolean
  gallery_allow_download: boolean
}
