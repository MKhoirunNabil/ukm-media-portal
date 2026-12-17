import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { UploadCloud, X, CheckCircle2, AlertTriangle, FileVideo, FileImage, Loader2, FolderOpen, Images } from 'lucide-react'
import { fetchActiveCollections, fetchPublicSettings, createUploadSession } from '../lib/api'
import { formatBytes, isImageFile, isVideoFile, sanitizeFilename } from '../lib/format'
import { runUploadQueue, type UploadEngineStatus } from '../lib/chunkUploader'
import { useToast } from '../components/Toast'

interface UploadFile {
  id: string
  file: File
  status: UploadEngineStatus
  sent: number
  message?: string
}

export default function Home() {
  const toast = useToast()
  const [uploadEnabled, setUploadEnabled] = useState<boolean | null>(null)
  const [galleryEnabled, setGalleryEnabled] = useState(false)
  const [allowedExt, setAllowedExt] = useState('mp4,mov,mkv,webm,avi,m4v,jpg,jpeg,png,webp,gif')
  const [maxSizeMb, setMaxSizeMb] = useState(10240)
  const [collections, setCollections] = useState<{ id: string; name: string; slug: string }[]>([])
  const [code, setCode] = useState('')
  const [codeInput, setCodeInput] = useState('')
  const [uploaderName, setUploaderName] = useState('')
  const [collectionId, setCollectionId] = useState('')
  const [queue, setQueue] = useState<UploadFile[]>([])
  const [dragActive, setDragActive] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Read ?code= and ?collection= from the QR URL on mount / route change.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const urlCode = params.get('code')
    if (urlCode) {
      setCode(urlCode)
      setCodeInput(urlCode)
    }
    const urlCollection = params.get('collection')
    if (urlCollection) setCollectionId((prev) => prev || findCollectionSlug(urlCollection))
  }, [])

  const findCollectionSlug = (slug: string): string =>
    collections.find((c) => c.slug === slug)?.id ?? ''

  // Load public config + collections. Dipisah agar satu yang gagal
  // tidak membuat halaman kolaps — halaman tetap menampilkan form
  // (upload tetap di-gate server-side di Edge Function).
  useEffect(() => {
    let cancelled = false

    fetchPublicSettings()
      .then((settings) => {
        if (cancelled) return
        setUploadEnabled(settings.upload_enabled)
        setGalleryEnabled(settings.gallery_enabled)
        setAllowedExt(settings.allowed_extensions)
        setMaxSizeMb(settings.max_file_size_mb)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        // Jangan biarkan halaman stuck di "Memuat…" — tampilkan form
        // dengan default; upload tetap di-kontrol server.
        setUploadEnabled(true)
        toast.show('error', err instanceof Error ? err.message : 'Gagal memuat konfigurasi upload.')
      })

    fetchActiveCollections()
      .then((cols) => {
        if (cancelled) return
        setCollections(cols)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        toast.show('error', err instanceof Error ? err.message : 'Gagal memuat sesi acara.')
      })

    return () => {
      cancelled = true
    }
  }, [toast])

  // Setelah daftar sesi tersedia, terapkan ?collection= dari URL jika belum terpilih.
  useEffect(() => {
    if (collectionId) return
    const params = new URLSearchParams(window.location.search)
    const urlCollection = params.get('collection')
    if (urlCollection) {
      const found = collections.find((c) => c.slug === urlCollection)
      if (found) setCollectionId(found.id)
    }
  }, [collections, collectionId])

  // Normalisasi: pastikan allowedExt selalu string sebelum di-split,
  // agar tidak crash jika data pengaturan belum lengkap.
  const allowedExtList = (allowedExt ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)

  const acceptAttribute = useMemo(
    () => allowedExtList.map((e) => `.${e}`).join(','),
    [allowedExtList],
  )

  const validateFile = (file: File): string | null => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!allowedExtList.includes(ext)) {
      return `Jenis file tidak diizinkan: .${ext || '(tanpa ekstensi)'}`
    }
    const maxBytes = maxSizeMb * 1024 * 1024
    if (file.size > maxBytes) {
      return `Ukuran file melebihi batas maksimal ${maxSizeMb} MB.`
    }
    if (file.size === 0) return 'File kosong tidak dapat di-upload.'
    return null
  }

  const addFiles = useCallback(
    (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList)
      const invalid: string[] = []
      const newItems: UploadFile[] = incoming
        .map((file) => {
          const err = validateFile(file)
          if (err) {
            invalid.push(`${file.name}: ${err}`)
            return null
          }
          return {
            id: crypto.randomUUID(),
            file,
            status: 'queued',
            sent: 0,
          }
        })
        .filter(Boolean) as UploadFile[]

      if (invalid.length) {
        toast.show('error', invalid.join(' '))
      }
      if (newItems.length) {
        setQueue((prev) => [...prev, ...newItems])
      }
    },
    [allowedExt, maxSizeMb, toast],
  )

  const startUploads = async () => {
    if (!code.trim()) {
      toast.show('error', 'Masukkan kode akses upload terlebih dahulu.')
      return
    }
    if (!collectionId) {
      toast.show('error', 'Pilih sesi acara terlebih dahulu.')
      return
    }
    if (queue.length === 0) {
      toast.show('error', 'Tambahkan file sebelum memulai upload.')
      return
    }

    setSubmitting(true)
    try {
      const results = await runUploadQueue(
        queue.map((q) => q.file),
        async (file) => {
          const session = await createUploadSession({
            code: code.trim(),
            collection_id: collectionId,
            filename: sanitizeFilename(file.name),
            mime_type: file.type || mimeFromName(file.name),
            file_size: file.size,
            uploader_name: uploaderName.trim() || undefined,
          })
          return session
        },
        (index, sent) => {
          setQueue((prev) =>
            prev.map((q, i) => (i === index ? { ...q, status: 'uploading', sent } : q)),
          )
        },
        (index, status, message) => {
          setQueue((prev) =>
            prev.map((q, i) => (i === index ? { ...q, status, message } : q)),
          )
        },
      )
      const failedCount = results.filter((r) => !r.ok).length
      if (failedCount > 0) {
        toast.show('error', `${failedCount} file gagal dikirim. Lihat daftar di atas.`)
      } else {
        toast.show('success', 'Semua file berhasil masuk ke Google Drive.')
        setQueue([])
      }
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Upload gagal. Silakan coba lagi.')
    } finally {
      setSubmitting(false)
    }
  }

  const removeFromQueue = (id: string) => {
    setQueue((prev) => prev.filter((q) => q.id !== id))
  }

  // Disabled state while uploads run: sequential queue processes files one at a time.
  const activeCount = queue.filter((q) => q.status === 'uploading').length
  const anyUploading = activeCount > 0

  const galleryHref = useMemo(() => {
    const params = new URLSearchParams()
    const currentCode = code || codeInput.trim()
    if (currentCode) params.set('code', currentCode)
    const selectedCol = collections.find((c) => c.id === collectionId)
    if (selectedCol?.slug) params.set('collection', selectedCol.slug)
    const qs = params.toString()
    return qs ? `/gallery?${qs}` : '/gallery'
  }, [code, codeInput, collections, collectionId])

  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="mx-auto flex min-h-screen max-w-lg flex-col px-4 py-8 sm:px-6">
        <header className="mb-6 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900">
              Unggah Foto &amp; Video Acara
            </h1>
            <p className="mt-1 text-sm text-zinc-500">
              File dikirim langsung ke folder acara di Google Drive.
            </p>
          </div>
          {galleryEnabled && (
            <Link to={galleryHref} className="btn-secondary shrink-0 whitespace-nowrap">
              <Images className="h-4 w-4" />
              Galeri
            </Link>
          )}
        </header>

        {uploadEnabled === null ? (
          <div className="surface p-6">
            <p className="text-sm text-zinc-500">Memuat konfigurasi upload…</p>
          </div>
        ) : !uploadEnabled ? (
          <div className="surface flex flex-col items-center gap-3 p-10 text-center">
            <AlertTriangle className="h-8 w-8 text-amber-500" />
            <p className="text-sm font-medium text-zinc-700">Upload saat ini ditutup oleh panitia.</p>
            <p className="text-sm text-zinc-500">
              Silakan hubungi panitia acara jika Anda perlu mengirim file.
            </p>
          </div>
        ) : (
          <>
            {/* Code gate */}
            <section className="surface mb-4 p-5">
              <label className="label" htmlFor="code">
                Kode Akses Upload
              </label>
              {code ? (
                <div className="flex items-center gap-2">
                  <div className="flex flex-1 items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    <span className="font-mono">Kode akses terisi</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCode('')
                      setCodeInput('')
                    }}
                    className="btn-ghost min-h-[40px]"
                    aria-label="Ganti kode akses"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <input
                    id="code"
                    type="text"
                    inputMode="text"
                    autoCapitalize="none"
                    autoComplete="off"
                    className="input font-mono"
                    placeholder="Scan kode QR atau masukkan kode akses"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    onBlur={() => {
                      if (codeInput.trim()) setCode(codeInput.trim())
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && codeInput.trim()) {
                        setCode(codeInput.trim())
                      }
                    }}
                    maxLength={64}
                  />
                  {codeInput.trim() && (
                    <button
                      type="button"
                      onClick={() => setCode(codeInput.trim())}
                      className="btn-secondary shrink-0 whitespace-nowrap"
                    >
                      Terapkan
                    </button>
                  )}
                </div>
              )}
              {!code && (
                <p className="mt-2 text-xs text-zinc-400">
                  Kode diberikan pada kode QR di lokasi acara.
                </p>
              )}
            </section>

            {/* Form card */}
            <section className="surface p-5">
              <div className="space-y-5">
                <div>
                  <label className="label" htmlFor="uploader-name">
                    Nama / Divisi Pengirim <span className="font-normal normal-case text-zinc-400">(opsional)</span>
                  </label>
                  <input
                    id="uploader-name"
                    type="text"
                    className="input"
                    placeholder="contoh: Andi - Divisi Acara"
                    value={uploaderName}
                    onChange={(e) => setUploaderName(e.target.value)}
                    maxLength={120}
                  />
                </div>

                <div>
                  <label className="label" htmlFor="collection">
                    Pilih Sesi / Folder Acara
                  </label>
                  <select
                    id="collection"
                    className="input"
                    value={collectionId}
                    onChange={(e) => setCollectionId(e.target.value)}
                    disabled={collections.length === 0}
                  >
                    <option value="" disabled>
                      {collections.length === 0 ? 'Belum ada sesi acara aktif' : 'Pilih sesi acara…'}
                    </option>
                    {collections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Drop zone */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Area upload: seret file atau pilih file"
                  onClick={() => !anyUploading && fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && !anyUploading) {
                      e.preventDefault()
                      fileInputRef.current?.click()
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    setDragActive(true)
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault()
                    setDragActive(false)
                    if (anyUploading) return
                    addFiles(e.dataTransfer.files)
                  }}
                  className={`flex flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed px-4 py-10 text-center transition-colors ${
                    dragActive
                      ? 'border-zinc-900 bg-zinc-100'
                      : 'border-zinc-300 bg-zinc-50 hover:bg-zinc-100'
                  } ${anyUploading ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
                >
                  <UploadCloud className="h-8 w-8 text-zinc-400" />
                  <p className="text-sm font-medium text-zinc-700">
                    Seret file atau pilih dari perangkat
                  </p>
                  <p className="text-xs text-zinc-400">
                    Foto &amp; video · maksimal {maxSizeMb} MB per file
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={acceptAttribute}
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) addFiles(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </div>

                {/* Queue list */}
                {queue.length > 0 && (
                  <ul className="divide-y divide-zinc-100 border-t border-zinc-100">
                    {queue.map((item) => {
                      const percent = item.file.size > 0 ? Math.round((item.sent / item.file.size) * 100) : 0
                      const done = item.status === 'completed'
                      const failed = item.status === 'failed'
                      const uploading = item.status === 'uploading'
                      return (
                        <li key={item.id} className="py-3 first:pt-0">
                          <div className="flex items-center gap-3">
                            <span className="shrink-0">
                              {isVideoFile(item.file.name, item.file.type) ? (
                                <FileVideo className="h-4 w-4 text-zinc-500" />
                              ) : isImageFile(item.file.name, item.file.type) ? (
                                <FileImage className="h-4 w-4 text-zinc-500" />
                              ) : (
                                <FolderOpen className="h-4 w-4 text-zinc-400" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <p
                                  className="truncate text-sm font-medium text-zinc-800"
                                  title={item.file.name}
                                >
                                  {item.file.name}
                                </p>
                                <span className="shrink-0 text-xs text-zinc-400">
                                  {formatBytes(item.file.size)}
                                </span>
                              </div>
                              {done ? (
                                <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-emerald-600">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Berhasil masuk ke Google Drive
                                </p>
                              ) : failed ? (
                                <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-red-600">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  {item.message || 'Gagal — coba lagi nanti'}
                                </p>
                              ) : uploading ? (
                                <div className="mt-1.5 flex items-center gap-2">
                                  <div
                                    className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-200"
                                    role="progressbar"
                                    aria-label={`Progress ${percent} persen`}
                                    aria-valuenow={percent}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                  >
                                    <div
                                        className="h-full rounded-full bg-zinc-900 transition-[width] duration-300"
                                        style={{ width: `${percent}%` }}
                                    />
                                  </div>
                                  <span className="shrink-0 text-xs tabular-nums text-zinc-500">
                                    {formatBytes(item.sent)} / {formatBytes(item.file.size)} · {percent}%
                                  </span>
                                </div>
                              ) : (
                                <p className="mt-1 text-xs text-zinc-400">Menunggu antrian…</p>
                              )}
                            </div>
                            {!uploading && (
                              <button
                                type="button"
                                onClick={() => removeFromQueue(item.id)}
                                aria-label={`Hapus ${item.file.name} dari antrian`}
                                className="rounded p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}

                {/* Action */}
                <button
                  type="button"
                  onClick={startUploads}
                  disabled={submitting || !code || !collectionId || queue.length === 0}
                  className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting || anyUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <UploadCloud className="h-4 w-4" />
                  )}
                  {anyUploading ? 'Mengirim…' : 'Kirim ke Google Drive'}
                </button>

                {queue.length === 0 && (
                  <p className="text-center text-xs text-zinc-400">
                    Foto dan video yang dikirim tidak dapat didownload kembali dari halaman ini.
                  </p>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}

function mimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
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
