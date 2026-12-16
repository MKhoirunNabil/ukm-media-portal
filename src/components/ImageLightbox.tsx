import { useCallback, useEffect, useState } from 'react'
import { X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize, ImageIcon, Download } from 'lucide-react'
import { adminThumbUrl, adminStreamUrl } from '../lib/api'
import { useAuthMediaUrl } from '../lib/useAuthMedia'
import type { MediaItem } from '../lib/types'
import { Spinner } from './Toast'

interface Props {
  items: MediaItem[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  getThumbUrl?: (fileId: string) => string
  getStreamUrl?: (fileId: string) => string
  galleryToken?: string
  allowDownload?: boolean
  onDownload?: (item: MediaItem) => void
}

type FitMode = 'contain' | 'fill'

/**
 * Image lightbox with zoom and fit controls, plus Previous/Next
 * navigation across images in the current folder.
 */
export function ImageLightbox({
  items,
  index,
  onIndexChange,
  onClose,
  getThumbUrl = adminThumbUrl,
  getStreamUrl = adminStreamUrl,
  galleryToken,
  allowDownload = false,
  onDownload,
}: Props) {
  const [zoom, setZoom] = useState(1)
  const [fit, setFit] = useState<FitMode>('contain')

  const item = items[index]
  const imageItems = items.filter((i) => i.isImage)
  const imageIndex = imageItems.findIndex((i) => i.id === item?.id)

  // Ambil gambar lewat fetch terautentikasi (full stream agar tajam & real-time).
  const targetUrl = item ? (zoom > 1 ? getStreamUrl(item.id) : getThumbUrl(item.id)) : null
  const primary = useAuthMediaUrl(targetUrl, galleryToken)
  const fallback = useAuthMediaUrl(primary.error && item ? getStreamUrl(item.id) : null, galleryToken)
  const resolvedSrc = primary.src ?? fallback.src
  const loading = primary.loading || (primary.error && fallback.loading)

  const go = useCallback(
    (dir: -1 | 1) => {
      if (imageItems.length <= 1) return
      const next = (imageIndex + dir + imageItems.length) % imageItems.length
      const target = imageItems[next]
      const targetIndex = items.findIndex((i) => i.id === target.id)
      setZoom(1)
      onIndexChange(targetIndex)
    },
    [imageIndex, imageItems, items, onIndexChange],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
    }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [go, onClose])

  if (!item) return null

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950/90"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3 text-zinc-100">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{item.name}</p>
          <p className="text-xs text-zinc-400">
            {imageItems.length > 1 ? `${imageIndex + 1} dari ${imageItems.length}` : '1 dari 1'}
          </p>
        </div>
        <div className="flex items-center gap-1">
          {allowDownload && onDownload && (
            <button
              onClick={() => onDownload(item)}
              className="rounded p-2 text-zinc-300 transition-colors hover:bg-zinc-800"
              aria-label="Download foto asli"
              title="Download Asli"
            >
              <Download className="h-4 w-4" />
            </button>
          )}
          <button
            onClick={() => setZoom((z) => Math.max(1, +(z - 0.5).toFixed(2)))}
            className="rounded p-2 text-zinc-300 transition-colors hover:bg-zinc-800"
            aria-label="Perkecil"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            onClick={() => setZoom((z) => Math.min(4, +(z + 0.5).toFixed(2)))}
            className="rounded p-2 text-zinc-300 transition-colors hover:bg-zinc-800"
            aria-label="Perbesar"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            onClick={() => setFit((f) => (f === 'contain' ? 'fill' : 'contain'))}
            className="rounded p-2 text-zinc-300 transition-colors hover:bg-zinc-800"
            aria-label={fit === 'contain' ? 'Ubah ke sesuai layar' : 'Ubah ke isi layar'}
            title={fit === 'contain' ? 'Sesuai layar' : 'Isi layar'}
          >
            <Maximize className="h-4 w-4" />
          </button>
          <button
            onClick={onClose}
            className="rounded p-2 text-zinc-300 transition-colors hover:bg-zinc-800"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Image stage */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner className="h-6 w-6 text-zinc-500" />
          </div>
        )}
        {resolvedSrc ? (
          <img
            src={resolvedSrc}
            alt={item.name}
            style={{
              maxWidth: fit === 'contain' ? '100%' : 'none',
              maxHeight: fit === 'contain' ? '100%' : 'none',
              transform: `scale(${zoom})`,
              transition: 'transform 120ms ease-out',
              objectFit: fit === 'contain' ? 'contain' : 'fill',
              cursor: zoom > 1 ? 'zoom-out' : 'zoom-in',
            }}
            onClick={() => {
              if (zoom > 1) setZoom(1)
              else setZoom(2)
            }}
            className="select-none rounded"
          />
        ) : !loading ? (
          <p className="text-sm text-zinc-400">Gagal memuat pratinjau foto.</p>
        ) : null}

        {imageItems.length > 1 && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation()
                go(-1)
              }}
              className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full border border-zinc-700 bg-zinc-900 p-2 text-zinc-100 transition-colors hover:bg-zinc-800"
              aria-label="Foto sebelumnya"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation()
                go(1)
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-zinc-700 bg-zinc-900 p-2 text-zinc-100 transition-colors hover:bg-zinc-800"
              aria-label="Foto berikutnya"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}
      </div>

      {/* Footer hint */}
      <div className="flex items-center justify-center gap-1.5 border-t border-zinc-800 py-2 text-xs text-zinc-400">
        <ImageIcon className="h-3.5 w-3.5" />
        Klik gambar untuk perbesar / perkecil · Esc untuk tutup
      </div>
    </div>
  )
}
