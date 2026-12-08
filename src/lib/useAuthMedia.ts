import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const blobCache = new Map<string, string>()

/**
 * Mengambil gambar/thumbnail terproteksi menggunakan header Authorization + apikey
 * agar tetap berjalan meskipun Supabase gateway mengaktifkan verify_jwt.
 */
export function useAuthMediaUrl(url: string | null): {
  src: string | null
  loading: boolean
  error: boolean
} {
  const [src, setSrc] = useState<string | null>(() => (url ? blobCache.get(url) ?? null : null))
  const [loading, setLoading] = useState<boolean>(() => Boolean(url && !blobCache.has(url)))
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!url) {
      setSrc(null)
      setLoading(false)
      setError(false)
      return
    }

    const cached = blobCache.get(url)
    if (cached) {
      setSrc(cached)
      setLoading(false)
      setError(false)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(false)

    ;(async () => {
      try {
        const { data } = await supabase.auth.getSession()
        const token = data.session?.access_token
        const headers: Record<string, string> = {
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
        }
        if (token) headers.Authorization = `Bearer ${token}`

        // Strip query token when sending via Authorization header.
        const cleanUrl = url.split('?')[0]
        const res = await fetch(cleanUrl, { headers })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        if (cancelled) return
        const objectUrl = URL.createObjectURL(blob)
        blobCache.set(url, objectUrl)
        setSrc(objectUrl)
        setLoading(false)
      } catch {
        if (!cancelled) {
          setError(true)
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [url])

  return { src, loading, error }
}
