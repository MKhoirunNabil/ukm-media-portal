/**
 * chunkUploader — real chunked XHR upload engine.
 *
 * Splits a file into 8 MiB slices and PUTs each slice sequentially
 * DIRECTLY to the Google Drive resumable session URI returned by the
 * `upload-session` edge function. File bytes never pass through Supabase
 * or Cloudflare.
 *
 * Features:
 *  - Sequential queue processing per file
 *  - Real-time progress via xhr.upload.onprogress
 *  - Automatic retry/resume on network hiccups (per-chunk)
 *  - Session URL validation (each slice resumes from byte offsets)
 *  - Completion verification through the upload-complete endpoint
 */

import { completeUpload } from './api'
import { sanitizeFilename } from './format'

export const CHUNK_SIZE = 8 * 1024 * 1024 // 8 MiB
const REQUEST_TIMEOUT_MS = 300_000 // 300s per chunk
const MAX_CHUNK_RETRIES = 3

export type ProgressCallback = (sent: number, total: number) => void
export type StatusCallback = (status: UploadEngineStatus, message?: string) => void

export type UploadEngineStatus = 'uploading' | 'paused' | 'completed' | 'failed'

interface UploadTask {
  file: File
  sessionIdentifier: string
  uploadUrl: string
  uploaderName?: string
}

interface SliceResult {
  ok: boolean
  error?: string
  driveFileId?: string
}

/**
 * Uploads a single file with chunked resumable PUT requests.
 * Resolves with the verified receipt once the upload-complete endpoint
 * confirms the file landed in Google Drive.
 */
export interface UploadFileResult {
  receipt: { name: string; mime_type: string; size: string; drive_file_id: string }
  uploader_name?: string
}

export async function uploadFileChunked(
  task: UploadTask,
  onProgress: ProgressCallback,
  onStatus: StatusCallback,
): Promise<UploadFileResult> {
  const { file, sessionIdentifier, uploadUrl, uploaderName } = task
  const total = file.size
  let sent = 0
  let driveFileId: string | undefined

  onStatus('uploading')

  while (sent < total) {
    const start = sent
    const end = Math.min(start + CHUNK_SIZE, total) - 1
    const contentLength = end - start + 1

    let sliceResult: SliceResult = { ok: false }
    for (let attempt = 1; attempt <= MAX_CHUNK_RETRIES; attempt++) {
      sliceResult = await putSlice(uploadUrl, file, start, end, contentLength, onProgress, sent)
      if (sliceResult.ok) break
      if (attempt < MAX_CHUNK_RETRIES) {
        onStatus('paused', `Mencoba lagi (${attempt}/${MAX_CHUNK_RETRIES})…`)
        await new Promise((r) => setTimeout(r, 1500 * attempt))
      }
    }

    if (!sliceResult.ok) {
      onStatus('failed', sliceResult.error || 'Gagal mengirim file.')
      throw new Error(sliceResult.error || 'Gagal mengirim file.')
    }

    if (sliceResult.driveFileId) driveFileId = sliceResult.driveFileId
    sent = end + 1
  }

  // All chunks sent — verify completion server-side.
  onStatus('uploading', 'Memverifikasi file di Google Drive…')
  const completion = await completeUpload({
    session_identifier: sessionIdentifier,
    drive_file_id: driveFileId,
  })

  if (completion.status !== 'completed' || !completion.receipt) {
    onStatus('failed', 'Verifikasi upload gagal. Silakan coba lagi.')
    throw new Error('Verifikasi upload gagal.')
  }

  onStatus('completed', 'Berhasil masuk ke Google Drive')
  return { receipt: completion.receipt, uploader_name: uploaderName }
}

/**
 * PUTs one slice to the resumable session URI via XMLHttpRequest.
 * `sent` is the number of bytes already transferred (for progress math).
 */
function putSlice(
  uploadUrl: string,
  file: File,
  start: number,
  end: number,
  contentLength: number,
  onProgress: ProgressCallback,
  sentSoFar: number,
): Promise<SliceResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()

    let settled = false
    const finish = (result: SliceResult) => {
      if (settled) return
      settled = true
      xhr.abort()
      resolve(result)
    }

    const timeout = setTimeout(() => {
      finish({ ok: false, error: 'Waktu pengiriman timeout. Mencoba kembali…' })
    }, REQUEST_TIMEOUT_MS)

    xhr.upload.onprogress = (e: ProgressEvent) => {
      if (e.lengthComputable) {
        const transferred = sentSoFar + Math.min(e.loaded, contentLength)
        onProgress(Math.min(transferred, file.size), file.size)
      }
    }

    xhr.onload = () => {
      clearTimeout(timeout)
      // 200/201 = session complete; 308 = chunk accepted, continue.
      if (xhr.status >= 200 && xhr.status < 300) {
        let driveFileId: string | undefined
        try {
          const parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as { id?: string }) : null
          if (parsed?.id) driveFileId = parsed.id
        } catch {
          /* ignore non-JSON body */
        }
        finish({ ok: true, driveFileId })
      } else if (xhr.status === 308) {
        finish({ ok: true })
      } else {
        finish({ ok: false, error: `Server merespons dengan status ${xhr.status}.` })
      }
    }

    xhr.onerror = () => {
      clearTimeout(timeout)
      finish({ ok: false, error: 'Koneksi terputus. Mencoba kembali…' })
    }

    xhr.onabort = () => {
      clearTimeout(timeout)
      if (!settled) {
        finish({ ok: false, error: 'Pengiriman dibatalkan.' })
      }
    }

    xhr.open('PUT', uploadUrl, true)
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    xhr.setRequestHeader('Content-Range', `bytes ${start}-${end}/${file.size}`)
    xhr.send(file.slice(start, end + 1))
  })
}

/**
 * High-level helper: prepares a session for each file and runs them as a
 * sequential queue, reporting per-file progress and results.
 */
export interface QueueTaskResult {
  filename: string
  ok: boolean
  error?: string
  receipt?: { name: string; mime_type: string; size: string; drive_file_id: string }
}

export async function runUploadQueue(
  files: File[],
  sessionFactory: (file: File) => Promise<{ session_identifier: string; upload_url: string }>,
  onFileProgress: (index: number, sent: number, total: number) => void,
  onFileStatus: (index: number, status: UploadEngineStatus, message?: string) => void,
): Promise<QueueTaskResult[]> {
  const results: QueueTaskResult[] = []

  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    try {
      const session = await sessionFactory(file)
      const receipt = await uploadFileChunked(
        {
          file,
          sessionIdentifier: session.session_identifier,
          uploadUrl: session.upload_url,
        },
        (sent, total) => onFileProgress(i, sent, total),
        (status, message) => onFileStatus(i, status, message),
      )
      results.push({ filename: sanitizeFilename(file.name), ok: true, receipt: receipt.receipt })
    } catch (err) {
      results.push({
        filename: sanitizeFilename(file.name),
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal mengunggah file.',
      })
    }
  }

  return results
}
