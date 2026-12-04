import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Search,
  LayoutGrid,
  List,
  ChevronRight,
  Home,
  FolderPlus,
  Folder,
} from 'lucide-react'
import {
  adminStreamUrl,
  createFolder,
  deleteItem,
  getAdminMediaList,
  getAdminSettings,
  moveItem,
  renameItem,
} from '../../lib/api'
import { formatBytes, formatDate } from '../../lib/format'
import type { MediaItem } from '../../lib/types'
import { AdminPageHeader } from '../../components/AdminLayout'
import { MediaCard, MediaRow } from '../../components/MediaCard'
import { VideoPlayerModal } from '../../components/VideoPlayerModal'
import { ImageLightbox } from '../../components/ImageLightbox'
import { RenameDialog, MoveDialog, DeleteDialog } from '../../components/ItemDialogs'
import { Modal } from '../../components/Modal'
import { useToast, Spinner } from '../../components/Toast'
import { supabase } from '../../lib/supabase'

const SORT_OPTIONS = [
  { value: 'newest', label: 'Terbaru' },
  { value: 'oldest', label: 'Terlama' },
  { value: 'name', label: 'Nama A-Z' },
  { value: 'size', label: 'Terbesar' },
]

const TYPE_OPTIONS = [
  { value: 'all', label: 'Semua' },
  { value: 'videos', label: 'Video' },
  { value: 'images', label: 'Foto' },
  { value: 'folders', label: 'Folder' },
]

type GridMode = 'grid' | 'list'

function normalizeItem(raw: Record<string, unknown>): MediaItem {
  const mimeType = String(raw.mimeType ?? '')
  const isFolder = mimeType === 'application/vnd.google-apps.folder'
  return {
    id: String(raw.id),
    name: String(raw.name ?? 'Tanpa nama'),
    mimeType,
    size: raw.size != null ? String(raw.size) : undefined,
    webViewLink: raw.webViewLink ? String(raw.webViewLink) : undefined,
    thumbnailLink: raw.thumbnailLink ? String(raw.thumbnailLink) : undefined,
    parents: raw.parents as string[] | undefined,
    createdTime: raw.createdTime ? String(raw.createdTime) : undefined,
    modifiedTime: raw.modifiedTime ? String(raw.modifiedTime) : undefined,
    kind: isFolder ? 'folder' : 'file',
    isVideo: !isFolder && mimeType.startsWith('video/'),
    isImage: !isFolder && mimeType.startsWith('image/'),
  }
}

export default function AdminMedia() {
  const toast = useToast()

  const [rootFolderId, setRootFolderId] = useState('')
  const [folderId, setFolderId] = useState('')
  const [breadcrumb, setBreadcrumb] = useState<{ id: string; name: string }[]>([])
  const [items, setItems] = useState<MediaItem[]>([])
  const [nextPageToken, setNextPageToken] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)

  const [search, setSearch] = useState('')
  const [searchDebounced, setSearchDebounced] = useState('')
  const [type, setType] = useState('all')
  const [sort, setSort] = useState('newest')
  const [view, setView] = useState<GridMode>(() => {
    const saved = localStorage.getItem('ukm-media-view')
    return saved === 'list' ? 'list' : 'grid'
  })

  // Dialogs
  const [previewItem, setPreviewItem] = useState<MediaItem | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [detailItem, setDetailItem] = useState<MediaItem | null>(null)
  const [renameItemState, setRenameItemState] = useState<MediaItem | null>(null)
  const [moveItemState, setMoveItemState] = useState<MediaItem | null>(null)
  const [deleteItemState, setDeleteItemState] = useState<MediaItem | null>(null)
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')

  useEffect(() => {
    localStorage.setItem('ukm-media-view', view)
  }, [view])

  // Debounce search.
  useEffect(() => {
    const t = setTimeout(() => setSearchDebounced(search.trim()), 350)
    return () => clearTimeout(t)
  }, [search])

  // Keep latest pagination token in a ref so `load` stays stable and the
  // reload effects don't loop after "load more".
  const nextPageTokenRef = useRef<string | null>(nextPageToken)
  useEffect(() => {
    nextPageTokenRef.current = nextPageToken
  }, [nextPageToken])

  const load = useCallback(async (opts?: { append?: boolean }) => {
    if (!folderId) return
    if (opts?.append) setLoadingMore(true)
    else setLoading(true)
    try {
      const res = await getAdminMediaList({
        folderId,
        search: searchDebounced || undefined,
        type: type === 'all' ? undefined : type,
        sort,
        pageToken: opts?.append ? nextPageTokenRef.current ?? undefined : undefined,
      })
      const normalized = (res.items as unknown as Record<string, unknown>[]).map(normalizeItem)
      setItems((prev) => (opts?.append ? [...prev, ...normalized] : normalized))
      setNextPageToken(res.next_page_token)
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal memuat media.')
      if (!opts?.append) setItems([])
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }, [folderId, searchDebounced, type, sort, toast])

  // Initialize: load admin settings to get the root folder id.
  useEffect(() => {
    let cancelled = false
    getAdminSettings()
      .then((s) => {
        if (cancelled) return
        setRootFolderId(s?.drive_root_folder_id ?? '')
        if (s?.drive_root_folder_id) setFolderId(s.drive_root_folder_id)
        else setLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        toast.show('error', err instanceof Error ? err.message : 'Gagal memuat konfigurasi Drive.')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [toast])

  useEffect(() => {
    if (rootFolderId) load()
  }, [rootFolderId, load])

  useEffect(() => {
    // Reload (not append) whenever filters change.
    if (folderId) load()
  }, [searchDebounced, type, sort, folderId])

  const folderItems = useMemo(() => items.filter((i) => i.kind === 'folder'), [items])

  const navigateIntoFolder = (folder: MediaItem) => {
    setBreadcrumb((prev) => [...prev, { id: folderId, name: folderName(folderId) }])
    setFolderId(folder.id)
    setItems([])
  }

  const folderName = (id: string): string =>
    breadcrumb.find((b) => b.id === id)?.name ?? (id === rootFolderId ? 'Folder Utama' : id)

  const goToCrumb = (crumb: { id: string; name: string }) => {
    setBreadcrumb((prev) => {
      const idx = prev.findIndex((b) => b.id === crumb.id)
      return idx === -1 ? prev : prev.slice(0, idx)
    })
    setFolderId(crumb.id)
    setItems([])
  }

  // ---- Actions -----------------------------------------------------------
  const handlePreview = (item: MediaItem) => {
    if (item.isVideo) {
      setPreviewItem(item)
    } else {
      const idx = items.findIndex((i) => i.id === item.id)
      setLightboxIndex(idx === -1 ? 0 : idx)
    }
  }

  const handleDetails = (item: MediaItem) => {
    if (item.kind === 'folder') {
      navigateIntoFolder(item)
    } else {
      setDetailItem(item)
    }
  }

  const handleDownload = async (item: MediaItem) => {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      const res = await fetch(adminStreamUrl(item.id), {
        headers: {
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      })
      if (!res.ok) {
        toast.show('error', 'Gagal mendownload file.')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = item.name
      a.click()
      URL.revokeObjectURL(url)
      toast.show('success', 'File didownload.')
    } catch {
      toast.show('error', 'Gagal mendownload file.')
    }
  }

  const handleRename = async (newName: string) => {
    if (!renameItemState) return
    try {
      await renameItem(renameItemState.id, newName)
      setItems((prev) =>
        prev.map((i) => (i.id === renameItemState.id ? { ...i, name: newName } : i)),
      )
      setDetailItem((d) => (d && d.id === renameItemState.id ? { ...d, name: newName } : d))
      toast.show('success', 'Nama diperbarui di Drive.')
      setRenameItemState(null)
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal mengubah nama.')
    }
  }

  const handleMove = async (targetFolderId: string) => {
    if (!moveItemState) return
    try {
      await moveItem(moveItemState.id, targetFolderId)
      setItems((prev) => prev.filter((i) => i.id !== moveItemState.id))
      toast.show('success', 'Item dipindahkan.')
      setMoveItemState(null)
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal memindahkan item.')
    }
  }

  const handleDelete = async () => {
    if (!deleteItemState) return
    try {
      await deleteItem(deleteItemState.id)
      setItems((prev) => prev.filter((i) => i.id !== deleteItemState.id))
      toast.show('success', 'Item dihapus dari Drive.')
      setDeleteItemState(null)
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal menghapus item.')
    }
  }

  const handleCreateFolder = async () => {
    const name = newFolderName.trim()
    if (!name) {
      toast.show('error', 'Masukkan nama folder.')
      return
    }
    try {
      await createFolder(name)
      toast.show('success', `Folder "${name}" dibuat.`)
      setNewFolderName('')
      setNewFolderOpen(false)
      load()
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Gagal membuat folder.')
    }
  }

  const handleOpenRoot = () => {
    setBreadcrumb([])
    setFolderId(rootFolderId)
    setItems([])
  }

  // ---- Render ------------------------------------------------------------
  const imageItems = items.filter((i) => i.isImage)

  return (
    <>
      <AdminPageHeader
        title="Media Library"
        subtitle="Kelola foto dan video acara yang tersimpan di Google Drive."
      />

      {/* Breadcrumb */}
      <nav aria-label="Navigasi folder" className="mb-4 flex flex-wrap items-center gap-1 text-sm">
        <button
          onClick={handleOpenRoot}
          className="flex items-center gap-1.5 rounded px-1.5 py-1 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
        >
          <Home className="h-3.5 w-3.5" />
          Folder Utama
        </button>
        {breadcrumb.map((crumb) => (
          <span key={`${crumb.id}-${crumb.name}`} className="flex items-center gap-1">
            <ChevronRight className="h-3.5 w-3.5 text-zinc-300" />
            <button
              onClick={() => goToCrumb(crumb)}
              className="rounded px-1.5 py-1 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
            >
              {crumb.name}
            </button>
          </span>
        ))}
        {breadcrumb.length === 0 && folderId !== rootFolderId && (
          <>
            <ChevronRight className="h-3.5 w-3.5 text-zinc-300" />
            <span className="px-1.5 text-zinc-700">
              {items.length ? folderName(folderId) : ''}
            </span>
          </>
        )}
      </nav>

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Main column */}
        <div className="min-w-0 flex-1">
          {/* Toolbar */}
          <div className="surface mb-4 flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                className="input pl-9"
                placeholder="Cari file…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Cari file"
              />
            </div>
            <select
              className="input w-auto"
              value={type}
              onChange={(e) => setType(e.target.value)}
              aria-label="Filter tipe"
            >
              {TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select
              className="input w-auto"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Urutkan"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <div className="flex rounded-md border border-zinc-300 bg-white p-0.5">
              <button
                onClick={() => setView('grid')}
                aria-label="Tampilan grid"
                aria-pressed={view === 'grid'}
                className={`rounded p-1.5 transition-colors ${
                  view === 'grid' ? 'bg-zinc-900 text-white' : 'text-zinc-500 hover:bg-zinc-50'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                onClick={() => setView('list')}
                aria-label="Tampilan daftar"
                aria-pressed={view === 'list'}
                className={`rounded p-1.5 transition-colors ${
                  view === 'list' ? 'bg-zinc-900 text-white' : 'text-zinc-500 hover:bg-zinc-50'
                }`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
            <button onClick={() => setNewFolderOpen(true)} className="btn-secondary">
              <FolderPlus className="h-4 w-4" />
              Folder
            </button>
          </div>

          {/* Items */}
          {loading ? (
            <div className="flex items-center justify-center surface p-16">
              <Spinner className="h-6 w-6 text-zinc-400" />
            </div>
          ) : items.length === 0 ? (
            <div className="surface flex flex-col items-center gap-2 p-16 text-center">
              <Folder className="h-8 w-8 text-zinc-300" />
              <p className="text-sm font-medium text-zinc-600">Folder ini kosong.</p>
              <p className="text-xs text-zinc-400">
                File yang di-upload peserta akan muncul di sini.
              </p>
            </div>
          ) : view === 'grid' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {items.map((item) => (
                <MediaCard
                  key={item.id}
                  item={item}
                  onPreview={handlePreview}
                  onDetails={handleDetails}
                  onDownload={handleDownload}
                  onRename={setRenameItemState}
                  onMove={setMoveItemState}
                  onDelete={setDeleteItemState}
                />
              ))}
            </div>
          ) : (
            <div className="surface overflow-hidden">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 text-xs font-medium uppercase tracking-wide text-zinc-400">
                    <th className="px-3 py-2">Nama</th>
                    <th className="hidden px-3 py-2 sm:table-cell">Tipe</th>
                    <th className="hidden px-3 py-2 md:table-cell">Ukuran</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <MediaRow
                      key={item.id}
                      item={item}
                      onPreview={handlePreview}
                      onDetails={handleDetails}
                      onDownload={handleDownload}
                      onRename={setRenameItemState}
                      onMove={setMoveItemState}
                      onDelete={setDeleteItemState}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {nextPageToken && items.length > 0 && (
            <div className="mt-4 flex justify-center">
              <button onClick={() => load({ append: true })} disabled={loadingMore} className="btn-secondary">
                {loadingMore ? <Spinner className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
               Muat lebih banyak
              </button>
            </div>
          )}
        </div>

        {/* Sticky details sidebar */}
        <aside className="w-full shrink-0 lg:w-72">
          <div className="surface sticky top-24 p-4">
            <h2 className="text-xs font-medium uppercase tracking-wide text-zinc-400">Detail Item</h2>
            {detailItem ? (
              <dl className="mt-3 space-y-2.5 text-sm">
                <DetailRow label="Nama" value={detailItem.name} />
                <DetailRow
                  label="Tipe"
                  value={
                    detailItem.kind === 'folder'
                      ? 'Folder'
                      : detailItem.isVideo
                        ? 'Video'
                        : detailItem.isImage
                          ? 'Foto'
                          : detailItem.mimeType || 'File'
                  }
                />
                <DetailRow
                  label="Ukuran"
                  value={detailItem.kind === 'folder' ? '—' : formatBytes(detailItem.size)}
                />
                <DetailRow
                  label="Modifikasi"
                  value={formatDate(detailItem.modifiedTime)}
                />
                <DetailRow
                  label="Berbuat"
                  value={formatDate(detailItem.createdTime)}
                />
                <DetailRow label="ID Drive" value={detailItem.id} mono />
                {detailItem.webViewLink && (
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-zinc-400">
                      Tautan Drive
                    </dt>
                    <dd>
                      <a
                        href={detailItem.webViewLink}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm text-zinc-700 underline-offset-2 hover:underline"
                      >
                        Buka di Google Drive
                      </a>
                    </dd>
                  </div>
                )}
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => setRenameItemState(detailItem)}
                    className="btn-secondary flex-1"
                  >
                    Ubah Nama
                  </button>
                  <button
                    onClick={() => setDeleteItemState(detailItem)}
                    className="btn-danger flex-1"
                  >
                    Hapus
                  </button>
                </div>
              </dl>
            ) : (
              <p className="mt-3 text-sm text-zinc-400">
                Pilih item untuk melihat detailnya. Folder dibuka dengan mengklik nama folder.
              </p>
            )}
          </div>
        </aside>
      </div>

      {/* Modals */}
      <VideoPlayerModal
        item={previewItem}
        onClose={() => setPreviewItem(null)}
        onDownload={handleDownload}
      />
      {lightboxIndex !== null && imageItems.length > 0 && (
        <ImageLightbox
          items={imageItems}
          index={Math.min(lightboxIndex, imageItems.length - 1)}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
      <RenameDialog item={renameItemState} onClose={() => setRenameItemState(null)} onSubmit={handleRename} />
      <MoveDialog
        item={moveItemState}
        folders={folderItems}
        currentFolderId={folderId}
        onClose={() => setMoveItemState(null)}
        onSubmit={handleMove}
      />
      <DeleteDialog
        item={deleteItemState}
        onClose={() => setDeleteItemState(null)}
        onSubmit={handleDelete}
      />
      <Modal
        open={newFolderOpen}
        title="Buat Folder"
        onClose={() => setNewFolderOpen(false)}
        footer={
          <>
            <button onClick={() => setNewFolderOpen(false)} className="btn-secondary">
              Batal
            </button>
            <button onClick={handleCreateFolder} className="btn-primary">
              Buat
            </button>
          </>
        }
      >
        <div>
          <label className="label" htmlFor="folder-name">
            Nama folder
          </label>
          <input
            id="folder-name"
            className="input"
            placeholder="contoh: Hari 2 - Penutupan"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleCreateFolder()
              }
            }}
            maxLength={80}
            autoFocus
          />
          <p className="mt-2 text-xs text-zinc-400">
            Folder dibuat di dalam folder utama acara di Google Drive.
          </p>
        </div>
      </Modal>
    </>
  )
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex gap-3">
      <dt className="w-20 shrink-0 text-xs font-medium uppercase tracking-wide text-zinc-400">
        {label}
      </dt>
      <dd className={`min-w-0 flex-1 text-zinc-700 ${mono ? 'break-all font-mono text-xs' : ''}`}>
        {value}
      </dd>
    </div>
  )
}
