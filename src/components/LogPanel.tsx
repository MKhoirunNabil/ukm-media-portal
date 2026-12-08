import { useEffect, useState } from 'react'
import { Terminal, Download, Trash2 } from 'lucide-react'
import { Modal } from './Modal'
import {
  getLogs,
  subscribe,
  clearLogs,
  downloadLogs,
  type LogEntry,
  type LogLevel,
} from '../lib/logger'

const LEVEL_STYLE: Record<LogLevel, string> = {
  info: 'text-zinc-700',
  warn: 'text-amber-600',
  error: 'text-red-600',
}

const LEVEL_LABEL: Record<LogLevel, string> = {
  info: 'INFO',
  warn: 'PERINGATAN',
  error: 'ERROR',
}

/**
 * Tombol mengambang untuk membuka panel log debug. Log mencatat tiap
 * panggilan API (URL, status, durasi, error) — berguna untuk melacak
 * penyebab "Failed to fetch" atau error lainnya.
 */
export function LogPanel() {
  const [open, setOpen] = useState(false)
  const [, setTick] = useState(0)

  // Re-render saat ada log baru.
  useEffect(() => subscribe(() => setTick((t) => t + 1)), [])

  const logs = getLogs()
  const errorCount = logs.filter((l) => l.level === 'error').length

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="Buka log debug"
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 text-sm font-medium text-zinc-700 shadow-sm transition-colors hover:bg-zinc-50 min-h-[44px]"
      >
        <Terminal className="h-4 w-4" />
        <span>Log</span>
        {errorCount > 0 && (
          <span className="flex h-4 min-w-[1rem] items-center justify-center rounded bg-red-500 px-1 text-[10px] font-semibold text-white">
            {errorCount}
          </span>
        )}
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Log Debug"
        size="xl"
        footer={
          <>
            <button
              onClick={clearLogs}
              className="btn-secondary"
            >
              <Trash2 className="h-4 w-4" />
              Bersihkan
            </button>
            <button
              onClick={downloadLogs}
              className="btn-primary"
            >
              <Download className="h-4 w-4" />
              Unduh log
            </button>
          </>
        }
      >
        {logs.length === 0 ? (
          <p className="text-sm text-zinc-500">
            Belum ada log. Lakukan tindakan (mis. tekan Hubungkan) untuk menangkap
            log panggilan API.
          </p>
        ) : (
          <ul className="space-y-2">
            {logs.map((entry) => (
              <LogRow key={entry.id} entry={entry} />
            ))}
          </ul>
        )}
      </Modal>
    </>
  )
}

function LogRow({ entry }: { entry: LogEntry }) {
  return (
    <li className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2">
      <div className="flex items-center gap-2 text-xs">
        <span className={`font-semibold ${LEVEL_STYLE[entry.level]}`}>
          {LEVEL_LABEL[entry.level]}
        </span>
        <span className="font-mono text-zinc-400">{entry.ts.replace('T', ' ')}</span>
        <span className="rounded bg-zinc-200 px-1.5 py-0.5 font-medium text-zinc-600">
          {entry.category}
        </span>
      </div>
      <p className="mt-1 text-sm font-medium text-zinc-900">{entry.message}</p>
      {entry.detail && (
        <p className="mt-0.5 break-all font-mono text-xs text-zinc-500">{entry.detail}</p>
      )}
    </li>
  )
}
