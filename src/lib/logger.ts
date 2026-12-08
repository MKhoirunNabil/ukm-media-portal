/**
 * Logger terstruktur untuk debugging panggilan API.
 *
 * "Failed to fetch" adalah error di *browser* — tidak muncul di terminal
 * VSCode. Logger ini mencatat tiap peristiwa ke ring buffer + localStorage
 * sekaligus menulis ke console (DevTools browser), sehingga saat tombol gagal
 * Anda bisa melihat URL, status, durasi, dan penyebabnya. Log bisa diekspor
 * jadi file untuk dibagikan.
 */

export type LogLevel = 'info' | 'warn' | 'error'

export interface LogEntry {
  id: number
  ts: string
  level: LogLevel
  category: string
  message: string
  detail?: string
}

const STORAGE_KEY = 'ukm-media-portal-logs'
const MAX_ENTRIES = 300
let nextId = 1

function loadEntries(): LogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    nextId = parsed.reduce((m, e) => Math.max(m, (e as LogEntry).id + 1), 1)
    return parsed as LogEntry[]
  } catch {
    return []
  }
}

function persist(entries: LogEntry[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
  } catch {
    /* localStorage penuh atau disabled — abaikan, buffer masih di memori */
  }
}

let entries: LogEntry[] = loadEntries()
const listeners = new Set<() => void>()

export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function notify() {
  listeners.forEach((fn) => fn())
}

export function getLogs(): LogEntry[] {
  return entries.slice()
}

export function clearLogs() {
  entries = []
  nextId = 1
  persist(entries)
  notify()
}

export function exportLogs(): string {
  return [
    'UKM Event Media Portal — Log Debug',
    `Dibuat: ${new Date().toISOString()}`,
    '='.repeat(64),
    ...entries.map(
      (e) =>
        `[${e.ts}] ${e.level.toUpperCase().padEnd(5)} [${e.category}] ${e.message}${
          e.detail ? `\n      -> ${e.detail}` : ''
        }`,
    ),
  ].join('\n')
}

export function downloadLogs() {
  const text = exportLogs()
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `ukm-media-log-${new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[:T]/g, '-')}.txt`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

const LEVEL_COLOR: Record<LogLevel, string> = {
  info: 'color:#0f172a;font-weight:600',
  warn: 'color:#d97706;font-weight:600',
  error: 'color:#dc2626;font-weight:600',
}

function write(level: LogLevel, category: string, message: string, detail?: string) {
  const entry: LogEntry = {
    id: nextId++,
    ts: new Date().toISOString(),
    level,
    category,
    message,
    detail,
  }
  entries = [entry, ...entries].slice(0, MAX_ENTRIES)
  persist(entries)
  notify()

  const method =
    level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'
  // eslint-disable-next-line no-console
  const consoleFn = (console as unknown as Record<string, (...a: unknown[]) => void>)[method]
  if (detail) consoleFn(`%c[${category}] ${entry.ts}`, LEVEL_COLOR[level], message, detail)
  else consoleFn(`%c[${category}] ${entry.ts}`, LEVEL_COLOR[level], message)
}

export const logger = {
  info: (category: string, message: string, detail?: string) =>
    write('info', category, message, detail),
  warn: (category: string, message: string, detail?: string) =>
    write('warn', category, message, detail),
  error: (category: string, message: string, detail?: string) =>
    write('error', category, message, detail),
}

/** Potong teks panjang agar ringkas di log. */
function snippet(text: string, max = 200): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

/**
 * Catat hasil panggilan API (fetch). Menangkap kegagalan jaringan
 * ("Failed to fetch") yang muncul sebagai TypeError dari fetch().
 */
export async function logApiCall<T>(
  category: string,
  label: string,
  url: string,
  method: string,
  fn: () => Promise<T>,
): Promise<T> {
  const start = performance.now()
  try {
    const result = await fn()
    const dur = Math.round(performance.now() - start)
    logger.info(category, `✓ ${method} ${label} berhasil`, `${dur}ms · ${url}`)
    return result
  } catch (err) {
    const dur = Math.round(performance.now() - start)
    const msg = err instanceof Error ? err.message : String(err)
    const status =
      err !== null && typeof err === 'object' && 'status' in err
        ? String((err as { status: unknown }).status)
        : undefined
    logger.error(
      category,
      `✗ ${method} ${label} gagal`,
      `${dur}ms${status ? ` · status ${status}` : ''} · ${msg} · ${url}`,
    )
    throw err
  }
}

export { snippet }
