import { useEffect, useRef, useState } from 'react'
import {
  RotateCcw,
  ExternalLink,
  Download,
  Volume2,
  VolumeX,
  Maximize2,
} from 'lucide-react'
import { Modal } from './Modal'
import { Spinner } from './Toast'
import { adminStreamUrl } from '../lib/api'
import { formatBytes, formatDuration } from '../lib/format'
import type { MediaItem } from '../lib/types'

interface Props {
  item: MediaItem | null
  onClose: () => void
  onDownload?: (item: MediaItem) => void
  getStreamUrl?: (fileId: string) => string
  allowDownload?: boolean
  showDriveLink?: boolean
}

const SPEEDS = ['0.5', '1', '1.5', '2']

/**
 * Built-in video player. Streams via the admin-media edge function.
 * If the browser cannot decode the codec, shows an honest fallback triad:
 * explanation + "Buka di Google Drive" + "Download Asli" + "Coba Lagi".
 */
export function VideoPlayerModal({
  item,
  onClose,
  onDownload,
  getStreamUrl = adminStreamUrl,
  allowDownload = true,
  showDriveLink = true,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [speed, setSpeed] = useState('1')
  const [muted, setMuted] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [duration, setDuration] = useState(0)

  // Reset state whenever a new item opens.
  useEffect(() => {
    if (item) {
      setStatus('loading')
      setDuration(0)
    }
  }, [item])

  // On close: pause, drop src, and load() to immediately stop network streaming.
  useEffect(() => {
    if (!item) return
    return () => {
      const video = videoRef.current
      if (video) {
        video.pause()
        video.removeAttribute('src')
        video.load()
      }
    }
  }, [item])

  if (!item) return null

  const handleError = () => {
    setStatus('error')
  }

  return (
    <Modal open={Boolean(item)} title={item.name} onClose={onClose} size="xl">
      <div className="space-y-3">
        <div className="overflow-hidden rounded-md border border-zinc-200 bg-zinc-950">
          <video
            ref={videoRef}
            src={getStreamUrl(item.id)}
            controls
            controlsList={allowDownload ? undefined : 'nodownload'}
            playsInline
            className="block max-h-[60vh] w-full bg-zinc-950"
            onLoadedMetadata={(e) => {
              setStatus('ready')
              setDuration(e.currentTarget.duration)
            }}
            onError={handleError}
            onPlay={() => setStatus((s) => (s === 'error' ? s : 'ready'))}
          />
          {status === 'loading' && (
            <div className="flex items-center justify-center p-16 text-zinc-400">
              <Spinner className="h-6 w-6" />
            </div>
          )}
          {status === 'error' && (
            <div className="flex flex-col items-center gap-3 p-8 text-center">
              <p className="text-sm font-medium text-zinc-200">
                Browser ini tidak dapat memutar format video ini.
              </p>
              <p className="max-w-md text-xs text-zinc-400">
                Format seperti MKV atau video HEVC mungkin tidak didukung oleh pemutar
                bawaan. File asli tetap aman di Google Drive.
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {showDriveLink && item.webViewLink && (
                  <a
                    href={item.webViewLink}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Buka di Google Drive
                  </a>
                )}
                {allowDownload && onDownload && (
                  <button onClick={() => onDownload(item)} className="btn-primary">
                    <Download className="h-4 w-4" />
                    Download Asli
                  </button>
                )}
                <button
                  onClick={() => {
                    const video = videoRef.current
                    if (!video) return
                    video.load()
                    setStatus('loading')
                  }}
                  className="btn-ghost text-zinc-300 hover:bg-zinc-800"
                >
                  <RotateCcw className="h-4 w-4" />
                  Coba Lagi
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Controls bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-md border border-zinc-200 bg-white p-0.5">
            {SPEEDS.map((s) => (
              <button
                key={s}
                onClick={() => {
                  setSpeed(s)
                  if (videoRef.current) videoRef.current.playbackRate = Number(s)
                }}
                className={`rounded px-3 py-1 text-xs font-medium transition-colors ${
                  speed === s ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {allowDownload && onDownload && (
              <button
                onClick={() => onDownload(item)}
                className="btn-ghost min-h-[36px] px-2.5"
                aria-label="Download video asli"
                title="Download Asli"
              >
                <Download className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={() => {
                const video = videoRef.current
                if (!video) return
                video.muted = !video.muted
                setMuted(video.muted)
              }}
              className="btn-ghost min-h-[36px] px-2.5"
              aria-label={muted ? 'Aktifkan suara' : 'Matikan suara'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              onClick={() => videoRef.current?.requestFullscreen()}
              className="btn-ghost min-h-[36px] px-2.5"
              aria-label="Mode penuh layar"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
            <span className="ml-1 text-xs tabular-nums text-zinc-400">
              {formatDuration(duration)} · {formatBytes(item.size)}
            </span>
          </div>
        </div>
      </div>
    </Modal>
  )
}

