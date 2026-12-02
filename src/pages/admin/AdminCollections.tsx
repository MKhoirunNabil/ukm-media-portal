import { useEffect, useRef, useState } from 'react'
import { FolderKanban, Plus, QrCode, Check, Power, RefreshCw, X } from 'lucide-react'
import {
  createFolder,
  listCollectionsAdmin,
  setCollectionActive,
} from '../../lib/api'
import { getAdminSettings } from '../../lib/api'
import { renderQrToCanvas, qrToDataUrl } from '../../lib/qr'
import { formatDate } from '../../lib/format'
import { AdminPageHeader } from '../../components/AdminLayout'
import { Modal } from '../../components/Modal'
import { useToast, Spinner } from '../../components/Toast'

interface CollectionRow {
  id: string
  name: string
  slug: string
  drive_folder_id: string | null
  is_active: boolean
  created_at: string
}

export default function AdminCollections() {
  const toast = useToast()
  const [rows, setRows] = useState<CollectionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [qrTarget, setQrTarget] = useState<{ kind: 'session'; collection: CollectionRow } | { kind: 'master' } | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      setRows(await listCollectionsAdmin())
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal memuat sesi acara.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const handleCreate = async () => {
    const name = newName.trim()
    if (!name) {
      toast.show('error', 'Masukkan nama sesi acara.')
      return
    }
    setCreating(true)
    try {
      await createFolder(name, name)
      toast.show('success', `Sesi "${name}" dibuat dengan folder di Drive.`)
      setNewName('')
      await load()
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal membuat sesi acara.')
    } finally {
      setCreating(false)
    }
  }

  const toggleActive = async (row: CollectionRow, active: boolean) => {
    try {
      await setCollectionActive(row.id, active)
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, is_active: active } : r)))
      toast.show('success', active ? 'Sesi diaktifkan.' : 'Sesi dinonaktifkan.')
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal mengubah status sesi.')
    }
  }

  return (
    <>
      <AdminPageHeader
        title="Sesi Acara"
        subtitle="Buat sesi acara dan bagi kode QR upload ke peserta."
      />

      <div className="surface overflow-hidden">
        {/* New collection */}
        <div className="flex flex-col gap-3 border-b border-zinc-200 p-4 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className="label" htmlFor="new-collection">
              Nama Sesi Acara
            </label>
            <input
              id="new-collection"
              className="input"
              placeholder="contoh: Hari 1 - Pembukaan"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate()
              }}
              maxLength={80}
            />
          </div>
          <button onClick={handleCreate} disabled={creating} className="btn-primary sm:w-auto">
            {creating ? <Spinner className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            Buat Sesi
          </button>
        </div>

        {/* Table */}
        {loading ? (
          <div className="flex items-center justify-center p-10">
            <Spinner className="h-5 w-5 text-zinc-400" />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center">
            <FolderKanban className="h-8 w-8 text-zinc-300" />
            <p className="text-sm font-medium text-zinc-600">Belum ada sesi acara.</p>
            <p className="text-xs text-zinc-400">Buat sesi acara pertama di atas.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs font-medium uppercase tracking-wide text-zinc-400">
                  <th className="px-4 py-2.5">Nama Sesi</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Dibuat</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-zinc-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-zinc-900">{row.name}</div>
                      <div className="font-mono text-xs text-zinc-400">/{row.slug}</div>
                    </td>
                    <td className="px-4 py-3">
                      {row.is_active ? (
                        <span className="badge border-emerald-200 bg-emerald-50 text-emerald-700">
                          <Check className="h-3 w-3" /> Aktif
                        </span>
                      ) : (
                        <span className="badge text-zinc-500">Nonaktif</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-zinc-500">{formatDate(row.created_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                        <button
                          onClick={() => setQrTarget({ kind: 'session', collection: row })}
                          className="btn-ghost min-h-[36px] px-2.5"
                          aria-label={`Kode QR untuk ${row.name}`}
                        >
                          <QrCode className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => toggleActive(row, !row.is_active)}
                          className={`btn-ghost min-h-[36px] px-2.5 ${row.is_active ? 'text-amber-600' : ''}`}
                          aria-label={row.is_active ? 'Nonaktifkan sesi' : 'Aktifkan sesi'}
                          title={row.is_active ? 'Nonaktifkan sesi' : 'Aktifkan sesi'}
                        >
                          <Power className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Master QR */}
      <div className="mt-6 surface p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">Kode QR Utama</h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Kode QR ini mengunggah ke sesi default (pilih sesi di halaman peserta).
            </p>
          </div>
          <button
            onClick={() => setQrTarget({ kind: 'master' })}
            className="btn-secondary"
          >
            <QrCode className="h-4 w-4" />
            Buka Kode QR
          </button>
        </div>
      </div>

      {qrTarget && (
        <QrModal
          target={qrTarget}
          onClose={() => setQrTarget(null)}
        />
      )}
    </>
  )
}

interface QrModalProps {
  target: { kind: 'session'; collection: CollectionRow } | { kind: 'master' }
  onClose: () => void
}

function QrModal({ target, onClose }: QrModalProps) {
  const toast = useToast()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [uploadCode, setUploadCode] = useState('')
  const [loadingSettings, setLoadingSettings] = useState(true)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    getAdminSettings()
      .then((s) => setUploadCode(s.upload_code))
      .catch((err: unknown) =>
        toast.show('error', err instanceof Error ? err.message : 'Gagal memuat kode akses.'),
      )
      .finally(() => setLoadingSettings(false))
  }, [toast])

  useEffect(() => {
    if (!canvasRef.current) return
    const render = () => {
      if (loadingSettings || !uploadCode || !canvasRef.current) {
        setTimeout(render, 200)
        return
      }
      renderQrToCanvas(canvasRef.current, buildUrl()).catch((err: unknown) =>
        toast.show('error', err instanceof Error ? err.message : 'Gagal membuat kode QR.'),
      )
    }
    render()
  }, [target, uploadCode, loadingSettings, toast])

  const downloadPng = async () => {
    if (!canvasRef.current) return
    setDownloading(true)
    try {
      const dataUrl = await qrToDataUrl(buildUrl())
      const link = document.createElement('a')
      link.href = dataUrl
      link.download = target.kind === 'session' ? `qr-${target.collection.slug}.png` : 'qr-upload-utama.png'
      link.click()
      toast.show('success', 'Kode QR didownload.')
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal mendownload kode QR.')
    } finally {
      setDownloading(false)
    }
  }

  const buildUrl = (): string => {
    const slug = target.kind === 'session' ? target.collection.slug : undefined
    const base = `${window.location.origin}${window.location.pathname}`
    if (slug) {
      return `${base}?code=${encodeURIComponent(uploadCode)}&collection=${encodeURIComponent(slug)}`
    }
    return `${base}?code=${encodeURIComponent(uploadCode)}`
  }

  const title = target.kind === 'session' ? `Kode QR · ${target.collection.name}` : 'Kode QR Utama'
  const hint =
    target.kind === 'session'
      ? 'Tampilkan kode ini di layar acara. Peserta memindainya untuk langsung mengunggah ke sesi ini.'
      : 'Tampilkan kode ini di lokasi acara. Peserta memindainya, lalu memilih sesi di halaman upload.'

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="btn-secondary">
            <X className="h-4 w-4" />
            Tutup
          </button>
          <button onClick={downloadPng} disabled={downloading || !uploadCode} className="btn-primary">
            {downloading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
            Download PNG QR
          </button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <div className="rounded-lg border border-zinc-200 bg-white p-4">
          <canvas ref={canvasRef} className="block" />
        </div>
        <p className="text-center text-sm text-zinc-500">{hint}</p>
        <code className="max-w-full break-all rounded bg-zinc-100 px-3 py-2 text-xs text-zinc-600">
          {buildUrl()}
        </code>
        {!uploadCode && !loadingSettings && (
          <p className="text-center text-xs text-amber-600">
            Kode akses upload belum ditetapkan di Pengaturan.
          </p>
        )}
      </div>
    </Modal>
  )
}
