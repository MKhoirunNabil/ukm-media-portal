import { useEffect, useRef, useState, type ComponentType } from 'react'
import {
  MoreHorizontal,
  Play,
  Eye,
  Info,
  ExternalLink,
  Pencil,
  FolderInput,
  Trash2,
  Folder,
  FileVideo,
  FileImage,
} from 'lucide-react'
import type { MediaItem } from '../lib/types'
import { formatBytes, formatDate } from '../lib/format'
import { adminThumbUrl } from '../lib/api'
import { useAuthMediaUrl } from '../lib/useAuthMedia'

interface MediaCardProps {
  item: MediaItem
  onPreview: (item: MediaItem) => void
  onDetails: (item: MediaItem) => void
  onDownload: (item: MediaItem) => void
  onRename: (item: MediaItem) => void
  onMove: (item: MediaItem) => void
  onDelete: (item: MediaItem) => void
}

type MenuEntry = {
  icon: ComponentType<{ className?: string }>
  label: string
  onClick?: () => void
  href?: string
  danger?: boolean
}

/** Per-card kebab menu. Opens on click; the trigger is visible on hover on
 * desktop and always visible on touch screens (see .kebab-trigger in CSS). */
export function MediaCard({ item, onPreview, onDetails, onDownload, onRename, onMove, onDelete }: MediaCardProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const thumb = useAuthMediaUrl(item.kind === 'file' ? adminThumbUrl(item.id) : null)

  const menuEntries = useMenuEntries(item, { onPreview, onDetails, onDownload, onRename, onMove, onDelete, close: () => setMenuOpen(false) })

  return (
    <div className="group surface relative flex flex-col overflow-hidden transition-colors hover:border-zinc-300">
      {item.kind === 'folder' ? (
        <button
          onClick={() => onDetails(item)}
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
            onClick={() => onPreview(item)}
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
          <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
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
              <span className="mt-0.5 block text-[11px] text-zinc-400">
                {formatBytes(item.size)} · {formatDate(item.modifiedTime)}
              </span>
            </span>
          </div>
        </>
      )}

      <KebabMenu
        open={menuOpen}
        onToggle={() => setMenuOpen((v) => !v)}
        entries={menuEntries}
        onClose={() => setMenuOpen(false)}
      />
    </div>
  )
}

/** List-row variant of the card. */
export function MediaRow({ item, onPreview, onDetails, onDownload, onRename, onMove, onDelete }: MediaCardProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuEntries = useMenuEntries(item, { onPreview, onDetails, onDownload, onRename, onMove, onDelete, close: () => setMenuOpen(false) })
  const isFolder = item.kind === 'folder'

  return (
    <tr className="group relative border-b border-zinc-100 transition-colors hover:bg-zinc-50">
      <td className="px-3 py-2.5">
        <button onClick={() => onDetails(item)} className="flex w-full items-center gap-3 text-left">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded ${
              isFolder ? 'bg-amber-50 text-amber-600' : 'bg-zinc-100 text-zinc-500'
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
            <span className="block truncate text-sm font-medium text-zinc-900" title={item.name}>
              {item.name}
            </span>
            {!isFolder && (
              <span className="block text-xs text-zinc-400">
                {formatBytes(item.size)} · {formatDate(item.modifiedTime)}
              </span>
            )}
          </span>
        </button>
      </td>
      <td className="hidden px-3 py-2.5 text-xs text-zinc-500 sm:table-cell">
        {isFolder ? 'Folder' : item.isImage ? 'Foto' : 'Video'}
      </td>
      <td className="hidden px-3 py-2.5 text-xs text-zinc-500 md:table-cell">
        {isFolder ? '—' : formatBytes(item.size)}
      </td>
      <td className="px-2 py-2.5 text-right">
        <KebabMenu
          open={menuOpen}
          onToggle={() => setMenuOpen((v) => !v)}
          entries={menuEntries}
          onClose={() => setMenuOpen(false)}
        />
      </td>
    </tr>
  )
}

function useMenuEntries(
  item: MediaItem,
  handlers: {
    onPreview: (item: MediaItem) => void
    onDetails: (item: MediaItem) => void
    onDownload: (item: MediaItem) => void
    onRename: (item: MediaItem) => void
    onMove: (item: MediaItem) => void
    onDelete: (item: MediaItem) => void
    close: () => void
  },
): MenuEntry[] {
  return [
    {
      icon: item.isVideo ? Play : Eye,
      label: item.isVideo ? 'Preview' : 'Lihat',
      onClick: () => {
        handlers.close()
        handlers.onPreview(item)
      },
    },
    {
      icon: Info,
      label: 'Detail',
      onClick: () => {
        handlers.close()
        handlers.onDetails(item)
      },
    },
    {
      icon: ExternalLink,
      label: 'Buka di Google Drive',
      href: item.webViewLink,
      onClick: handlers.close,
    },
    {
      icon: FileVideo,
      label: 'Download Asli',
      onClick: () => {
        handlers.close()
        handlers.onDownload(item)
      },
    },
    {
      icon: Pencil,
      label: 'Ubah Nama',
      onClick: () => {
        handlers.close()
        handlers.onRename(item)
      },
    },
    {
      icon: FolderInput,
      label: 'Pindahkan',
      onClick: () => {
        handlers.close()
        handlers.onMove(item)
      },
    },
    {
      icon: Trash2,
      label: 'Hapus',
      danger: true,
      onClick: () => {
        handlers.close()
        handlers.onDelete(item)
      },
    },
  ]
}

function KebabMenu({
  open,
  onToggle,
  entries,
  onClose,
}: {
  open: boolean
  onToggle: () => void
  entries: MenuEntry[]
  onClose: () => void
}) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onClickOutside = (e: MouseEvent) => {
      if (
        buttonRef.current &&
        !buttonRef.current.contains(e.target as Node) &&
        menuRef.current &&
        !menuRef.current.contains(e.target as Node)
      ) {
        onClose()
      }
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onClickOutside)
    document.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onClickOutside)
      document.removeEventListener('keydown', onEsc)
    }
  }, [open, onClose])

  return (
    <>
      <button
        ref={buttonRef}
        onClick={onToggle}
        aria-label="Opsi item"
        aria-haspopup="menu"
        aria-expanded={open}
        className="kebab-trigger absolute right-2 top-2 rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          className="absolute right-2 top-10 z-40 w-52 surface p-1 shadow-md"
        >
          {entries.map((entry) => {
            const Icon = entry.icon
            if (entry.href) {
              return (
                <a
                  key={entry.label}
                  role="menuitem"
                  href={entry.href}
                  target="_blank"
                  rel="noreferrer"
                  onClick={onClose}
                  className="flex items-center gap-2 rounded px-3 py-2 text-sm text-zinc-700 transition-colors hover:bg-zinc-50"
                >
                  <Icon className="h-3.5 w-3.5" />
                  {entry.label}
                </a>
              )
            }
            return (
              <button
                key={entry.label}
                role="menuitem"
                onClick={() => entry.onClick?.()}
                className={`flex w-full items-center gap-2 rounded px-3 py-2 text-sm transition-colors ${
                  entry.danger
                    ? 'text-red-700 hover:bg-red-50'
                    : 'text-zinc-700 hover:bg-zinc-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {entry.label}
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}
