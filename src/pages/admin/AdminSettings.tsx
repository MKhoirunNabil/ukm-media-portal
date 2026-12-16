import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  AlertCircle,
  Plug,
  Save,
  ShieldCheck,
  KeyRound,
  Power,
  HardDrive,
  FileArchive,
  Images,
  Download,
  ExternalLink,
} from 'lucide-react'
import {
  getAdminSettings,
  saveAdminSettings,
  getOAuthConnectUrl,
} from '../../lib/api'
import type { AdminSettings as AdminSettingsType } from '../../lib/types'
import { formatDate } from '../../lib/format'
import { AdminPageHeader } from '../../components/AdminLayout'
import { useToast, Spinner } from '../../components/Toast'

export default function AdminSettings() {
  const toast = useToast()
  const [settings, setSettings] = useState<AdminSettingsType | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)

  // Local form state
  const [rootFolderId, setRootFolderId] = useState('')
  const [uploadCode, setUploadCode] = useState('')
  const [uploadEnabled, setUploadEnabled] = useState(false)
  const [galleryEnabled, setGalleryEnabled] = useState(false)
  const [galleryAllowDownload, setGalleryAllowDownload] = useState(false)
  const [maxFileSizeMb, setMaxFileSizeMb] = useState('10240')
  const [allowedExtensions, setAllowedExtensions] = useState('')

  const applySettings = (s: AdminSettingsType) => {
    setSettings(s)
    setRootFolderId(s.drive_root_folder_id)
    setUploadCode(s.upload_code)
    setUploadEnabled(s.upload_enabled)
    setGalleryEnabled(Boolean(s.gallery_enabled))
    setGalleryAllowDownload(Boolean(s.gallery_allow_download))
    setMaxFileSizeMb(s.max_file_size_mb)
    setAllowedExtensions(s.allowed_extensions)
  }

  const load = async () => {
    setLoading(true)
    try {
      applySettings(await getAdminSettings())
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal memuat pengaturan.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const handleConnect = async () => {
    setConnecting(true)
    try {
      const result = await getOAuthConnectUrl()
      if (!result?.url) {
        throw new Error('Google Drive tidak merespons. Pastikan fungsi google-oauth sudah deployed.')
      }
      window.location.href = result.url
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal memulai koneksi Drive.')
      setConnecting(false)
    }
  }

  // The OAuth callback redirects back here with ?connected=1 or ?error=oauth.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const connected = params.get('connected')
    const error = params.get('error')
    if (connected === '1') {
      toast.show('success', 'Google Drive terhubung berhasil.')
    } else if (error === 'oauth') {
      toast.show('error', 'Otorisasi Google dibatalkan atau gagal. Silakan hubungkan ulang.')
    }
    // Clean the flags from the URL without losing history position.
    params.delete('connected')
    params.delete('error')
    const query = params.toString()
    const next = `${window.location.pathname}${query ? `?${query}` : ''}`
    window.history.replaceState({}, '', next)
    if (connected === '1') {
      load()
    }
  }, [toast])

  const extractFolderId = (raw: string) => {
    const trimmed = raw.trim()
    const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/)
    if (folderMatch) return folderMatch[1]
    const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/)
    if (idMatch) return idMatch[1]
    return trimmed
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const cleanedFolderId = extractFolderId(rootFolderId)
      const updated = await saveAdminSettings({
        drive_root_folder_id: cleanedFolderId,
        upload_code: uploadCode.trim(),
        upload_enabled: uploadEnabled,
        gallery_enabled: galleryEnabled,
        gallery_allow_download: galleryAllowDownload,
        max_file_size_mb: maxFileSizeMb,
        allowed_extensions: allowedExtensions,
      })
      applySettings({ ...(settings ?? {}), ...updated } as AdminSettingsType)
      toast.show('success', 'Pengaturan disimpan.')
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner className="h-6 w-6 text-zinc-400" />
      </div>
    )
  }

  return (
    <>
      <AdminPageHeader
        title="Pengaturan"
        subtitle="Kelola koneksi Google Drive dan batas upload peserta."
      />

      <div className="space-y-6">
        {/* Google Drive connection */}
        <section className="surface p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md ${
                  settings?.google_connected
                    ? 'bg-emerald-50 text-emerald-600'
                    : 'bg-zinc-100 text-zinc-500'
                }`}
              >
                {settings?.google_connected ? (
                  <CheckCircle2 className="h-5 w-5" />
                ) : (
                  <Plug className="h-5 w-5" />
                )}
              </span>
              <div>
                <h2 className="text-sm font-semibold text-zinc-900">Google Drive</h2>
                {settings?.google_connected ? (
                  <>
                    <p className="mt-0.5 text-xs text-emerald-700">Terhubung.</p>
                    <p className="text-xs text-zinc-400">
                      Otorisasi kedaluwarsa: {settings.google_expires_at ? formatDate(settings.google_expires_at) : '—'}
                    </p>
                  </>
                ) : (
                  <p className="mt-0.5 text-xs text-zinc-500">
                    Belum terhubung. Hubungkan akun organisasi untuk menyimpan media.
                  </p>
                )}
              </div>
            </div>
            <button
              onClick={handleConnect}
              disabled={connecting}
              className={settings?.google_connected ? 'btn-secondary' : 'btn-primary'}
            >
              {connecting ? <Spinner className="h-4 w-4" /> : <Plug className="h-4 w-4" />}
              {settings?.google_connected ? 'Hubungkan Ulang' : 'Hubungkan'}
            </button>
          </div>
        </section>

        {/* Upload policy */}
        <section className="surface p-5">
          <h2 className="text-sm font-semibold text-zinc-900">Kebijakan Upload</h2>

          <div className="mt-4 space-y-4">
            {/* Status toggle */}
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-md bg-zinc-100 text-zinc-600">
                  <Power className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium text-zinc-800">Status Upload Publik</p>
                  <p className="text-xs text-zinc-500">
                    Matikan secara instan untuk menghentikan semua upload peserta.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={uploadEnabled}
                aria-label="Status upload publik"
                onClick={() => setUploadEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  uploadEnabled ? 'bg-emerald-600' : 'bg-zinc-300'
                }`}
              >
                <span
                  className={`pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                    uploadEnabled ? 'translate-x-[22px]' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Access code */}
            <div>
              <label className="label flex items-center gap-1.5" htmlFor="upload-code">
                <KeyRound className="h-3.5 w-3.5" />
                Kode Akses Upload
              </label>
              <input
                id="upload-code"
                className="input font-mono"
                placeholder="kode yang dibagikan lewat kode QR"
                value={uploadCode}
                onChange={(e) => setUploadCode(e.target.value)}
                maxLength={64}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label flex items-center gap-1.5" htmlFor="max-size">
                  <HardDrive className="h-3.5 w-3.5" />
                  Ukuran Maksimal (MB)
                </label>
                <input
                  id="max-size"
                  type="number"
                  min={1}
                  max={102400}
                  className="input"
                  value={maxFileSizeMb}
                  onChange={(e) => setMaxFileSizeMb(e.target.value)}
                />
              </div>
              <div>
                <label className="label flex items-center gap-1.5" htmlFor="extensions">
                  <FileArchive className="h-3.5 w-3.5" />
                  Ekstensi Diizinkan
                </label>
                <input
                  id="extensions"
                  className="input font-mono"
                  placeholder="mp4, jpg, png"
                  value={allowedExtensions}
                  onChange={(e) => setAllowedExtensions(e.target.value)}
                />
              </div>
            </div>

            <div className="flex justify-end border-t border-zinc-100 pt-4">
              <button onClick={handleSave} disabled={saving} className="btn-primary">
                {saving ? <Spinner className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                Simpan Pengaturan
              </button>
            </div>
          </div>
        </section>

        {/* Public Gallery */}
        <section className="surface p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">Galeri &amp; Pemutar Media Publik</h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Memakai Kode Akses yang sama. Pengunjung dapat melihat foto &amp; memutar video di halaman galeri.
              </p>
            </div>
            <a
              href="/gallery"
              target="_blank"
              rel="noreferrer"
              className="btn-secondary shrink-0 whitespace-nowrap"
            >
              <ExternalLink className="h-4 w-4" />
              Buka Galeri
            </a>
          </div>

          <div className="mt-4 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-zinc-600">
                  <Images className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium text-zinc-800">Status Galeri Publik</p>
                  <p className="text-xs text-zinc-500">
                    Aktifkan agar peserta dapat melihat foto &amp; memutar video dengan kode akses.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={galleryEnabled}
                aria-label="Status galeri publik"
                onClick={() => setGalleryEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  galleryEnabled ? 'bg-emerald-600' : 'bg-zinc-300'
                }`}
              >
                <span
                  className={`pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                    galleryEnabled ? 'translate-x-[22px]' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-zinc-600">
                  <Download className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-medium text-zinc-800">Izinkan Download Publik</p>
                  <p className="text-xs text-zinc-500">
                    Jika dimatikan, pengunjung hanya bisa melihat foto &amp; menonton video tanpa tombol download.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={galleryAllowDownload}
                aria-label="Izinkan download publik"
                onClick={() => setGalleryAllowDownload((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  galleryAllowDownload ? 'bg-emerald-600' : 'bg-zinc-300'
                }`}
              >
                <span
                  className={`pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                    galleryAllowDownload ? 'translate-x-[22px]' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex justify-end border-t border-zinc-100 pt-4">
              <button type="button" onClick={handleSave} disabled={saving} className="btn-primary">
                {saving ? <Spinner className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                Simpan Pengaturan Galeri
              </button>
            </div>
          </div>
        </section>

        {/* Root folder */}
        <section className="surface p-5">
          <h2 className="text-sm font-semibold text-zinc-900">Folder Utama Drive</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Semua media dan sesi acara disimpan di dalam folder ini. ID folder dapat diambil
            dari tautan Drive folder utama organisasi.
          </p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              className="input font-mono"
              placeholder="ID folder Drive, contoh: 1AbC...xyz"
              value={rootFolderId}
              onChange={(e) => setRootFolderId(e.target.value)}
            />
            <button
              type="button"
              onClick={() => {
                setRootFolderId(rootFolderId.trim())
                handleSave()
              }}
              disabled={saving}
              className="btn-secondary shrink-0 whitespace-nowrap sm:w-auto"
            >
              {saving ? <Spinner className="h-4 w-4" /> : <Save className="h-4 w-4" />}
              Simpan ID Folder
            </button>
          </div>
        </section>

        {/* Security note */}
        <section className="surface flex items-start gap-3 p-5">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-zinc-500" />
          <p className="text-xs text-zinc-500">
            Token Google Drive dan kata sandi hanya disimpan di basis data dengan hak akses
            service role. File asli tidak pernah melewati server Supabase atau Cloudflare —
            peserta mengirim byte langsung ke Google Drive.
          </p>
        </section>

        {!settings?.google_connected && (
          <section className="surface flex items-start gap-3 border-amber-200 p-5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
            <p className="text-xs text-zinc-600">
              Upload peserta tidak akan berjalan sampai Google Drive terhubung dan ID folder
              utama diatur di atas.
            </p>
          </section>
        )}
      </div>
    </>
  )
}
