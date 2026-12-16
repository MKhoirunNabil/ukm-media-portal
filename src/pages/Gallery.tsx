import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ChevronRight,
  Download,
  Eye,
  FileImage,
  FileVideo,
  Folder,
  Home as HomeIcon,
  KeyRound,
  LayoutGrid,
  List,
  LogOut,
  Play,
  RefreshCw,
  Search,
  UploadCloud,
} from 'lucide-react'
import {
  ApiError,
  authenticatePublicGallery,
  fetchPublicSettings,
  getPublicMediaList,
  publicStreamUrl,
  publicThumbUrl,
} from '../lib/api'
import { formatBytes, formatDate } from '../lib/format'
import { useAuthMediaUrl } from '../lib/useAuthMedia'
import type { MediaItem } from '../lib/types'
import { VideoPlayerModal } from '../components/VideoPlayerModal'
import { ImageLightbox } from '../components/ImageLightbox'
import { Spinner, useToast } from '../components/Toast'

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
]

const SESSION_TOKEN_KEY = 'ukm-gallery-token'
const SESSION_CODE_KEY = 'ukm-gallery-code'

type GridMode = 'grid' | 'list'
type PublicMediaItem = MediaItem & { slug?: string }

function normalizeItem(raw: Record<string, unknown>): PublicMediaItem {
  const mimeType = String(raw.mimeType ?? '')
  const isFolder = mimeType === 'application/vnd.google-apps.folder'
  return {
    id: String(raw.id),
    name: String(raw.name ?? 'Tanpa nama'),
    slug: raw.slug ? String(raw.slug) : undefined,
    mimeType,
    size: raw.size != null ? String(raw.size) : undefined,
    parents: raw.parents as string[] | undefined,
    createdTime: raw.createdTime ? String(raw.createdTime) : undefined,
    modifiedTime: raw.modifiedTime ? String(raw.modifiedTime) : undefined,
    kind: isFolder ? 'folder' : 'file',
    isVideo: !isFolder && mimeType.startsWith('video/'),
    isImage: !isFolder && mimeType.startsWith('image/'),
  }
}

export default function Gallery() {
  const toast = useToast()

  const [galleryEnabled, setGalleryEnabled] = useState<boolean | null>(null)
  const [allowDownload, setAllowDownload] = useState(false)

  // Auth gate state
  const [codeInput, setCodeInput] = useState('')
  const [activeCode, setActiveCode] = useState('')
  const [galleryToken, setGalleryToken] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)

  // Folder & listing state
  const [folderId, setFolderId] = useState('')
  const [currentSlug, setCurrentSlug] = useState('')
  const [breadcrumb, setBreadcrumb] = useState<{ id: string; name: string; slug?: string }[]>([])
  const [items, setItems] = useState<PublicMediaItem[]>([])
  const [nextPageToken, setNextPageToken] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  // Filters & view
  const [search, setSearch] = useState('')
  const [searchDebounced, setSearchDebounced] = useState('')
  const [type, setType] = useState('all')
  const [sort, setSort] = useState('newest')
  const [view, setView] = useState<GridMode>(() => {
    const saved = localStorage.getItem('ukm-gallery-view')
    return saved === 'list' ? 'list' : 'grid'
  })

  // Preview modals
  const [previewVideo, setPreviewVideo] = useState<PublicMediaItem | null>(null)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  const initialCollectionRef = useRef<string | null>(
    new URLSearchParams(window.location.search).get('collection'),
  )
  const autoAppliedCollectionRef = useRef(false)
  const nextPageTokenRef = useRef<string | null>(nextPageToken)

  useEffect(() => {
    nextPageTokenRef.current = nextPageToken
  }, [nextPageToken])

  useEffect(() => {
    localStorage.setItem('ukm-gallery-view', view)
  }, [view])

  useEffect(() => {
    const t = setTimeout(() => setSearchDebounced(search.trim()), 350)
    return () => clearTimeout(t)
  }, [search])

  const unlockWithCode = useCallback(
    async (rawCode: string, silentError = false) => {
      const trimmed = rawCode.trim()
      if (!trimmed) {
        if (!silentError) toast.show('error', 'Masukkan kode akses terlebih dahulu.')
        return
      }
      setVerifying(true)
      try {
        const res = await authenticatePublicGallery(trimmed)
        setGalleryToken(res.token)
        setActiveCode(trimmed)
        setAllowDownload(res.allow_download)
        setGalleryEnabled(true)
        sessionStorage.setItem(SESSION_TOKEN_KEY, res.token)
        sessionStorage.setItem(SESSION_CODE_KEY, trimmed)
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          setGalleryEnabled(false)
        }
        if (!silentError) {
          toast.show('error', err instanceof Error ? err.message : 'Kode akses tidak valid.')
        }
      } finally {
        setVerifying(false)
      }
    },
    [toast],
  )

  // Load public settings + auto-unlock if ?code= or cached session exists.
  useEffect(() => {
    let cancelled = false
    const params = new URLSearchParams(window.location.search)
    const urlCode = params.get('code')?.trim() || ''
    const cachedToken = sessionStorage.getItem(SESSION_TOKEN_KEY)
    const cachedCode = sessionStorage.getItem(SESSION_CODE_KEY) || ''

    if (urlCode) setCodeInput(urlCode)
    else if (cachedCode) setCodeInput(cachedCode)

    fetchPublicSettings()
      .then((s) => {
        if (cancelled) return
        setGalleryEnabled(s.gallery_enabled)
        setAllowDownload(s.gallery_allow_download)
        if (!s.gallery_enabled) return

        if (urlCode && urlCode !== cachedCode) {
          void unlockWithCode(urlCode, false)
        } else if (cachedToken && cachedCode) {
          setGalleryToken(cachedToken)
          setActiveCode(cachedCode)
        } else if (urlCode) {
          void unlockWithCode(urlCode, false)
        }
      })
      .catch(() => {
        if (cancelled) return
        // Jika RPC belum dimigrasi, biarkan halaman tetap bisa dicoba (dibatasi server-side).
        setGalleryEnabled(true)
        if (urlCode) void unlockWithCode(urlCode, true)
      })

    return () => {
      cancelled = true
    }
  }, [unlockWithCode])

  const clearSession = useCallback(() => {
    setGalleryToken(null)
    setItems([])
    setFolderId('')
    setBreadcrumb([])
    sessionStorage.removeItem(SESSION_TOKEN_KEY)
    sessionStorage.removeItem(SESSION_CODE_KEY)
  }, [])

  const load = useCallback(
    async (opts?: { append?: boolean }) => {
      if (!galleryToken) return
      if (opts?.append) setLoadingMore(true)
      else setLoading(true)
      try {
        const res = await getPublicMediaList(galleryToken, {
          folderId: folderId || undefined,
          search: searchDebounced || undefined,
          type: type === 'all' ? undefined : type,
          sort,
          pageToken: opts?.append ? nextPageTokenRef.current ?? undefined : undefined,
        })
        setAllowDownload(res.allow_download)
        const normalized = (res.items as unknown as Record<string, unknown>[]).map(normalizeItem)
        setItems((prev) => (opts?.append ? [...prev, ...normalized] : normalized))
        setNextPageToken(res.next_page_token)

        // Jika masuk dari ?collection=<slug>, langsung buka sesi tersebut.
        if (!folderId && initialCollectionRef.current && !autoAppliedCollectionRef.current) {
          const target = normalized.find(
            (i) => i.kind === 'folder' && i.slug === initialCollectionRef.current,
          )
          if (target) {
            autoAppliedCollectionRef.current = true
            setBreadcrumb([{ id: target.id, name: target.name, slug: target.slug }])
            setFolderId(target.id)
            setCurrentSlug(target.slug ?? '')
          }
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          clearSession()
          toast.show('error', 'Sesi galeri berakhir. Masukkan kode akses kembali.')
        } else if (err instanceof ApiError && err.status === 403) {
          setGalleryEnabled(false)
          clearSession()
        } else {
          toast.show('error', err instanceof Error ? err.message : 'Gagal memuat galeri.')
        }
        if (!opts?.append) setItems([])
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [galleryToken, folderId, searchDebounced, type, sort, clearSession, toast],
  )

  useEffect(() => {
    if (galleryToken) void load()
  }, [galleryToken, load])

  const imageItems = useMemo(() => items.filter((i) => i.isImage), [items])

  const enterFolder = (folder: PublicMediaItem) => {
    setBreadcrumb((prev) => [...prev, { id: folder.id, name: folder.name, slug: folder.slug }])
    setFolderId(folder.id)
    if (folder.slug) setCurrentSlug(folder.slug)
    setItems([])
  }

  const goToRoot = () => {
    setBreadcrumb([])
    setFolderId('')
    setCurrentSlug('')
    setItems([])
  }

  const goToCrumb = (index: number) => {
    const target = breadcrumb[index]
    setBreadcrumb((prev) => prev.slice(0, index + 1))
    setFolderId(target.id)
    if (target.slug) setCurrentSlug(target.slug)
    setItems([])
  }

  const handlePreview = (item: PublicMediaItem) => {
    if (item.kind === 'folder') {
      enterFolder(item)
      return
    }
    if (item.isVideo) {
      setPreviewVideo(item)
    } else if (item.isImage) {
      const idx = imageItems.findIndex((i) => i.id === item.id)
      setLightboxIndex(idx === -1 ? 0 : idx)
    }
  }

  const handleDownload = (item: MediaItem) => {
    if (!galleryToken || !allowDownload) return
    const url = publicStreamUrl(item.id, galleryToken, true)
    const a = document.createElement('a')
    a.href = url
    a.download = item.name
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const uploadHref = useMemo(() => {
    const params = new URLSearchParams()
    const codeForLink = activeCode || codeInput.trim()
    if (codeForLink) params.set('code', codeForLink)
    const slugForLink = currentSlug || initialCollectionRef.current || ''
    if (slugForLink) params.set('collection', slugForLink)
    const qs = params.toString()
    return qs ? `/?${qs}` : '/'
  }, [activeCode, codeInput, currentSlug])

  const handleSubmitCode = (e: FormEvent) => {
    e.preventDefault()
    void unlockWithCode(codeInput, false)
  }

  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Header */}
        <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900">
              Galeri Foto &amp; Video Acara
            </h1>
            <p className="mt-1 text-sm text-zinc-500">
              Lihat dan putar dokumentasi acara yang telah diunggah.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to={uploadHref} className="btn-primary">
              <UploadCloud className="h-4 w-4" />
              Upload Media
            </Link>
            {galleryToken && (
              <button
                type="button"
                onClick={clearSession}
                className="btn-secondary"
                title="Keluar dan ganti kode akses"
              >
                <LogOut className="h-4 w-4" />
                Ganti Kode
              </button>
            )}
          </div>
        </header>

        <main>
          {galleryEnabled === null ? (
            <div className="surface flex items-center justify-center p-14">
              <Spinner className="h-6 w-6 text-zinc-400" />
            </div>
          ) : !galleryEnabled ? (
            <div className="surface mx-auto flex max-w-lg flex-col items-center gap-3 p-10 text-center">
              <AlertTriangle className="h-8 w-8 text-amber-500" />
              <p className="text-sm font-medium text-zinc-700">
                Galeri publik saat ini ditutup oleh panitia.
              </p>
              <p className="text-sm text-zinc-500">
                Anda tetap dapat mengunggah foto dan video melalui halaman upload jika sedang dibuka.
              </p>
              <Link to={uploadHref} className="btn-secondary mt-2">
                <UploadCloud className="h-4 w-4" />
                Kembali ke Halaman Upload
              </Link>
            </div>
          ) : !galleryToken ? (
            /* Code gate */
            <div className="mx-auto max-w-md">
              <form onSubmit={handleSubmitCode} className="surface space-y-4 p-6">
                <div>
                  <label className="label flex items-center gap-1.5" htmlFor="gallery-code">
                    <KeyRound className="h-3.5 w-3.5" />
                    Kode Akses Acara
                  </label>
                  <input
                    id="gallery-code"
                    type="text"
                    inputMode="text"
                    autoCapitalize="none"
                    autoComplete="off"
                    className="input font-mono"
                    placeholder="Masukkan kode akses dari panitia / QR"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    maxLength={64}
                    autoFocus
                  />
                  <p className="mt-2 text-xs text-zinc-500">
                    Gunakan kode akses yang sama dengan halaman upload acara.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={verifying || !codeInput.trim()}
                  className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {verifying ? <Spinner className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  {verifying ? 'Memeriksa kode…' : 'Buka Galeri'}
                </button>
              </form>
            </div>
          ) : (
            <>
              {/* Breadcrumb */}
              <nav aria-label="Navigasi folder" className="mb-4 flex flex-wrap items-center gap-1 text-sm">
                <button
                  type="button"
                  onClick={goToRoot}
                  className={`flex items-center gap-1.5 rounded px-1.5 py-1 transition-colors hover:bg-zinc-100 ${
                    breadcrumb.length === 0 ? 'font-medium text-zinc-900' : 'text-zinc-500 hover:text-zinc-900'
                  }`}
                >
                  <HomeIcon className="h-3.5 w-3.5" />
                  Sesi Acara
                </button>
                {breadcrumb.map((crumb, idx) => (
                  <span key={`${crumb.id}-${idx}`} className="flex items-center gap-1">
                    <ChevronRight className="h-3.5 w-3.5 text-zinc-300" />
                    <button
                      type="button"
                      onClick={() => goToCrumb(idx)}
                      className={`rounded px-1.5 py-1 transition-colors hover:bg-zinc-100 ${
                        idx === breadcrumb.length - 1
                          ? 'font-medium text-zinc-900'
                          : 'text-zinc-500 hover:text-zinc-900'
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </span>
                ))}
              </nav>

              {/* Toolbar */}
              <div className="surface mb-4 flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="search"
                    className="input pl-9"
                    placeholder={folderId ? 'Cari foto atau video…' : 'Cari sesi acara…'}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Cari media"
                  />
                </div>
                {folderId && (
                  <>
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
                  </>
                )}
                <div className="flex items-center gap-2">
                  <div className="flex rounded-md border border-zinc-300 bg-white p-0.5">
                    <button
                      type="button"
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
                      type="button"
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
                  <button
                    type="button"
                    onClick={() => void load()}
                    disabled={loading}
                    className="btn-secondary"
                    aria-label="Muat ulang galeri"
                    title="Muat ulang"
                  >
                    <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Items */}
              {loading ? (
                <div className="surface flex items-center justify-center p-16">
                  <Spinner className="h-6 w-6 text-zinc-400" />
                </div>
              ) : items.length === 0 ? (
                <div className="surface flex flex-col items-center gap-2 p-16 text-center">
                  <Folder className="h-8 w-8 text-zinc-300" />
                  <p className="text-sm font-medium text-zinc-700">
                    {folderId ? 'Belum ada media di sesi ini.' : 'Belum ada sesi acara aktif.'}
                  </p>
                  <p className="text-xs text-zinc-500">
                    Foto atau video yang baru diunggah akan langsung muncul di sini.
                  </p>
                  <Link to={uploadHref} className="btn-primary mt-2">
                    <UploadCloud className="h-4 w-4" />
                    Upload Foto / Video
                  </Link>
                </div>
              ) : view === 'grid' ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {items.map((item) => (
                    <PublicMediaCard
                      key={item.id}
                      item={item}
                      galleryToken={galleryToken}
                      allowDownload={allowDownload}
                      onOpen={handlePreview}
                      onDownload={handleDownload}
                    />
                  ))}
                </div>
              ) : (
                <div className="surface overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-zinc-200 text-xs font-medium uppercase tracking-wide text-zinc-500">
                        <th className="px-3 py-2.5">Nama</th>
                        <th className="hidden px-3 py-2.5 sm:table-cell">Tipe</th>
                        <th className="hidden px-3 py-2.5 md:table-cell">Ukuran</th>
                        {allowDownload && <th className="px-3 py-2.5 text-right">Aksi</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {items.map((item) => {
                        const isFolder = item.kind === 'folder'
                        return (
                          <tr key={item.id} className="hover:bg-zinc-50">
                            <td className="px-3 py-2.5">
                              <button
                                type="button"
                                onClick={() => handlePreview(item)}
                                className="flex w-full items-center gap-3 text-left"
                              >
                                <span
                                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded ${
                                    isFolder
                                      ? 'bg-amber-50 text-amber-600'
                                      : 'bg-zinc-100 text-zinc-500'
                                  }`}
                                >
                                  {isFolder ? (
                                    <Folder className="h-4 w-4" />
                                  ) : item.isImage ? (
                                    <FileImage className="h-4 w-4" />
                                  ) : (
                                    <FileVideo className="h-4 w-4" />
                                  )}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate font-medium text-zinc-900">
                                    {item.name}
                                  </span>
                                  {!isFolder && (
                                    <span className="block text-xs text-zinc-500">
                                      {formatBytes(item.size)} · {formatDate(item.modifiedTime)}
                                    </span>
                                  )}
                                </span>
                              </button>
                            </td>
                            <td className="hidden px-3 py-2.5 text-xs text-zinc-500 sm:table-cell">
                              {isFolder ? 'Sesi / Folder' : item.isImage ? 'Foto' : 'Video'}
                            </td>
                            <td className="hidden px-3 py-2.5 text-xs text-zinc-500 md:table-cell">
                              {isFolder ? '—' : formatBytes(item.size)}
                            </td>
                            {allowDownload && (
                              <td className="px-3 py-2.5 text-right">
                                {!isFolder && (
                                  <button
                                    type="button"
                                    onClick={() => handleDownload(item)}
                                    className="btn-ghost min-h-[36px] px-2.5"
                                    aria-label={`Download ${item.name}`}
                                    title="Download Asli"
                                  >
                                    <Download className="h-4 w-4" />
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination */}
              {nextPageToken && items.length > 0 && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void load({ append: true })}
                    disabled={loadingMore}
                    className="btn-secondary"
                  >
                    {loadingMore ? <Spinner className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    Muat lebih banyak
                  </button>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Preview Modals */}
      {galleryToken && (
        <>
          <VideoPlayerModal
            item={previewVideo}
            onClose={() => setPreviewVideo(null)}
            onDownload={allowDownload ? handleDownload : undefined}
            getStreamUrl={(id) => publicStreamUrl(id, galleryToken)}
            allowDownload={allowDownload}
            showDriveLink={false}
          />
          {lightboxIndex !== null && imageItems.length > 0 && (
            <ImageLightbox
              items={imageItems}
              index={Math.min(lightboxIndex, imageItems.length - 1)}
              onIndexChange={setLightboxIndex}
              onClose={() => setLightboxIndex(null)}
              getThumbUrl={(id) => publicThumbUrl(id, galleryToken)}
              getStreamUrl={(id) => publicStreamUrl(id, galleryToken)}
              galleryToken={galleryToken}
              allowDownload={allowDownload}
              onDownload={allowDownload ? handleDownload : undefined}
            />
          )}
        </>
      )}
    </div>
  )
}

function PublicMediaCard({
  item,
  galleryToken,
  allowDownload,
  onOpen,
  onDownload,
}: {
  item: PublicMediaItem
  galleryToken: string
  allowDownload: boolean
  onOpen: (item: PublicMediaItem) => void
  onDownload: (item: MediaItem) => void
}) {
  const thumb = useAuthMediaUrl(
    item.kind === 'file' ? publicThumbUrl(item.id, galleryToken) : null,
    galleryToken,
  )

  return (
    <div className="group surface relative flex flex-col overflow-hidden transition-colors hover:border-zinc-300">
      {item.kind === 'folder' ? (
        <button
          type="button"
          onClick={() => onOpen(item)}
          className="flex flex-1 flex-col items-start gap-3 p-4 text-left"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-md bg-amber-50 text-amber-600">
            <Folder className="h-5 w-5" />
          </span>
          <span className="w-full truncate text-sm font-medium text-zinc-900">{item.name}</span>
        </button>
      ) : (
        <>
          <button
            type="button"
            onClick={() => onOpen(item)}
            className="relative block aspect-video w-full overflow-hidden bg-zinc-100"
            aria-label={item.isVideo ? `Putar ${item.name}` : `Lihat ${item.name}`}
          >
            {thumb.src ? (
              <img
                src={thumb.src}
                alt={item.name}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="absolute inset-0 flex items-center justify-center text-zinc-400">
                {item.isVideo ? (
                  <FileVideo className="h-8 w-8" />
                ) : (
                  <FileImage className="h-8 w-8" />
                )}
              </span>
            )}
            {item.isVideo && (
              <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-zinc-950/70 px-2 py-0.5 text-xs font-medium text-white">
                <Play className="h-3 w-3" /> Video
              </span>
            )}
            <span className="absolute inset-0 flex items-center justify-center bg-zinc-950/0 opacity-0 transition-opacity group-hover:bg-zinc-950/20 group-hover:opacity-100">
              <Eye className="h-6 w-6 text-white" />
            </span>
          </button>
          <div className="flex items-center gap-2 px-3 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                {item.isImage ? (
                  <FileImage className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                ) : (
                  <FileVideo className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                )}
                <span className="truncate text-xs font-medium text-zinc-800" title={item.name}>
                  {item.name}
                </span>
              </span>
              <span className="mt-0.5 block text-[11px] text-zinc-500">
                {formatBytes(item.size)} · {formatDate(item.modifiedTime)}
              </span>
            </span>
            {allowDownload && (
              <button
                type="button"
                onClick={() => onDownload(item)}
                className="rounded p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
                aria-label={`Download ${item.name}`}
                title="Download Asli"
              >
                <Download className="h-4 w-4" />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
