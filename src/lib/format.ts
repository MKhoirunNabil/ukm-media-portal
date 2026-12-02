/** Formatting helpers shared across the app. */

export function formatBytes(bytes: number | string | undefined | null): string {
  const n = typeof bytes === 'string' ? parseInt(bytes, 10) : bytes
  if (!n || Number.isNaN(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1)
  const value = n / Math.pow(1024, i)
  const digits = i === 0 || value >= 100 ? 0 : 1
  return `${value.toFixed(digits)} ${units[i]}`
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export function fileExtension(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

export function isVideoFile(name: string, mime?: string): boolean {
  if (mime?.startsWith('video/')) return true
  return ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'].includes(fileExtension(name))
}

export function isImageFile(name: string, mime?: string): boolean {
  if (mime?.startsWith('image/')) return true
  return ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(fileExtension(name))
}

export function sanitizeFilename(name: string): string {
  return name.replace(/[/\\]/g, '_').slice(0, 255)
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('Gagal membaca file'))
    reader.readAsText(file)
  })
}
