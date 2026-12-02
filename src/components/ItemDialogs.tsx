import { useEffect, useState, type FormEvent } from 'react'
import { AlertTriangle, FolderInput, Pencil } from 'lucide-react'
import { Modal } from './Modal'
import { Spinner } from './Toast'
import type { MediaItem } from '../lib/types'

// ---------------------------------------------------------------------------
// Rename dialog
// ---------------------------------------------------------------------------

export function RenameDialog({
  item,
  onClose,
  onSubmit,
}: {
  item: MediaItem | null
  onClose: () => void
  onSubmit: (newName: string) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setName(item?.name ?? '')
  }, [item])

  const save = async () => {
    const trimmed = name.trim()
    if (!trimmed || !item) return
    setSaving(true)
    try {
      await onSubmit(trimmed)
    } finally {
      setSaving(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void save()
  }

  return (
    <Modal
      open={Boolean(item)}
      title="Ubah Nama"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="btn-secondary">
            Batal
          </button>
          <button onClick={submit} disabled={saving || !name.trim()} className="btn-primary">
            {saving ? <Spinner className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
            Simpan
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="label" htmlFor="rename-input">
            Nama baru
          </label>
          <input
            id="rename-input"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void save()
              }
            }}
            maxLength={255}
          />
        </div>
        {item?.isImage || item?.isVideo ? (
          <p className="text-xs text-zinc-400">
            Nama juga diperbarui pada catatan upload di basis data.
          </p>
        ) : null}
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Move dialog
// ---------------------------------------------------------------------------

export function MoveDialog({
  item,
  folders,
  currentFolderId,
  onClose,
  onSubmit,
}: {
  item: MediaItem | null
  folders: MediaItem[]
  currentFolderId: string
  onClose: () => void
  onSubmit: (targetFolderId: string) => Promise<void>
}) {
  const [target, setTarget] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setTarget(currentFolderId)
  }, [currentFolderId, item])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!item || !target) return
    setSaving(true)
    try {
      await onSubmit(target)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={Boolean(item)}
      title="Pindahkan Item"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="btn-secondary">
            Batal
          </button>
          <button onClick={submit} disabled={saving || !target} className="btn-primary">
            {saving ? <Spinner className="h-4 w-4" /> : <FolderInput className="h-4 w-4" />}
            Pindahkan
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="label" htmlFor="move-target">
            Tujuan folder
          </label>
          <select
            id="move-target"
            className="input"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value={currentFolderId}>Folder utama acara</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-zinc-400">
          {item?.kind === 'folder'
            ? 'Folder tidak dapat dipindahkan ke dalam dirinya sendiri atau turunannya.'
            : 'File akan berpindah folder di Drive dan catatan upload diperbarui.'}
        </p>
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Delete confirmation
// ---------------------------------------------------------------------------

export function DeleteDialog({
  item,
  onClose,
  onSubmit,
}: {
  item: MediaItem | null
  onClose: () => void
  onSubmit: () => Promise<void>
}) {
  const [deleting, setDeleting] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!item) return
    setDeleting(true)
    try {
      await onSubmit()
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Modal
      open={Boolean(item)}
      title="Hapus Item"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="btn-secondary">
            Batal
          </button>
          <button onClick={submit} disabled={deleting} className="btn-danger-solid">
            {deleting ? <Spinner className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            Hapus Definitif
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <div className="flex gap-3">
          <span className="mt-0.5 shrink-0 rounded-md border border-red-200 bg-red-50 p-2">
            <AlertTriangle className="h-5 w-5 text-red-600" />
          </span>
          <p className="text-sm text-zinc-600">
            {item?.kind === 'folder'
              ? `Folder "${item?.name}" dan seluruh isinya akan dihapus dari Google Drive. Tindakan ini tidak dapat dibatalkan.`
              : `File "${item?.name}" akan dihapus dari Google Drive dan catatan upload. Tindakan ini tidak dapat dibatalkan.`}
          </p>
        </div>
      </form>
    </Modal>
  )
}
