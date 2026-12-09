import { useEffect, useRef, useState } from 'react'
import {
  FolderKanban,
  Plus,
  QrCode,
  Check,
  Power,
  RefreshCw,
  X,
  Pencil,
  Trash2,
  AlertTriangle,
} from 'lucide-react'
import {
  createFolder,
  deleteCollection,
  getAdminSettings,
  listCollectionsAdmin,
  renameCollection,
  setCollectionActive,
} from '../../lib/api'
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
  const [editTarget, setEditTarget] = useState<CollectionRow | null>(null)
  const [editName, setEditName] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<CollectionRow | null>(null)
  const [deleting, setDeleting] = useState(false)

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

  const openEdit = (row: CollectionRow) => {
    setEditTarget(row)
    setEditName(row.name)
  }

  const handleRename = async () => {
    if (!editTarget) return
    const trimmed = editName.trim()
    if (!trimmed) {
      toast.show('error', 'Nama sesi tidak boleh kosong.')
      return
    }
    setSavingEdit(true)
    try {
      await renameCollection(editTarget.id, trimmed, editTarget.drive_folder_id)
      setRows((prev) => prev.map((r) => (r.id === editTarget.id ? { ...r, name: trimmed } : r)))
      toast.show('success', 'Nama sesi dan folder Drive diperbarui.')
      setEditTarget(null)
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal mengubah nama sesi.')
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await deleteCollection(deleteTarget.id, deleteTarget.drive_folder_id)
      setRows((prev) => prev.filter((r) => r.id !== deleteTarget.id))
      toast.show('success', `Sesi "${deleteTarget.name}" dan folder Drive dihapus.`)
      setDeleteTarget(null)
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal menghapus sesi acara.')
    } finally {
      setDeleting(false)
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
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setQrTarget({ kind: 'session', collection: row })}
                          className="btn-ghost min-h-[36px] px-2.5"
                          aria-label={`Kode QR untuk ${row.name}`}
                          title="Kode QR"
                        >
                          <QrCode className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          className="btn-ghost min-h-[36px] px-2.5"
                          aria-label={`Ubah nama ${row.name}`}
                          title="Ubah nama sesi"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleActive(row, !row.is_active)}
                          className={`btn-ghost min-h-[36px] px-2.5 ${row.is_active ? 'text-amber-600' : ''}`}
                          aria-label={row.is_active ? 'Nonaktifkan sesi' : 'Aktifkan sesi'}
                          title={row.is_active ? 'Nonaktifkan sesi' : 'Aktifkan sesi'}
                        >
                          <Power className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(row)}
                          className="btn-ghost min-h-[36px] px-2.5 text-red-600 hover:bg-red-50 hover:text-red-700"
                          aria-label={`Hapus ${row.name}`}
                          title="Hapus sesi"
                        >
                          <Trash2 className="h-4 w-4" />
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

      {/* Modal Ubah Nama Sesi */}
      <Modal
        open={Boolean(editTarget)}
        title="Ubah Nama Sesi"
        onClose={() => !savingEdit && setEditTarget(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditTarget(null)}
              disabled={savingEdit}
              className="btn-secondary"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleRename}
              disabled={savingEdit || !editName.trim() || editName.trim() === editTarget?.name}
              className="btn-primary disabled:opacity-50"
            >
              {savingEdit ? <Spinner className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
              Simpan
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="edit-collection-name">
              Nama Sesi Acara
            </label>
            <input
              id="edit-collection-name"
              className="input"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && editName.trim() && editName.trim() !== editTarget?.name) {
                  e.preventDefault()
                  void handleRename()
                }
              }}
              maxLength={80}
              autoFocus
            />
          </div>
          <p className="text-xs text-zinc-500">
            Nama folder di Google Drive juga ikut diperbarui. Tautan QR sesi (/{editTarget?.slug}) tetap berfungsi.
          </p>
        </div>
      </Modal>

      {/* Modal Konfirmasi Hapus Sesi */}
      <Modal
        open={Boolean(deleteTarget)}
        title="Hapus Sesi Acara"
        onClose={() => !deleting && setDeleteTarget(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
              className="btn-secondary"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="btn-danger-solid disabled:opacity-50"
            >
              {deleting ? <Spinner className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
              Hapus Definitif
            </button>
          </>
        }
      >
        <div className="flex gap-3">
          <span className="mt-0.5 shrink-0 rounded-md border border-red-200 bg-red-50 p-2">
            <AlertTriangle className="h-5 w-5 text-red-600" />
          </span>
          <p className="text-sm text-zinc-600">
            Sesi <strong>&ldquo;{deleteTarget?.name}&rdquo;</strong> beserta folder dan seluruh file di dalamnya pada Google Drive akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.
          </p>
        </div>
      </Modal>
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
    if (loadingSettings || !uploadCode || !canvasRef.current) return
    renderQrToCanvas(canvasRef.current, buildUrl()).catch((err: unknown) =>
      toast.show('error', err instanceof Error ? err.message : 'Gagal membuat kode QR.'),
    )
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
    const base = `${window.location.origin}/`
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
