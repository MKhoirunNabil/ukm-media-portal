import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const blobCache = new Map<string, string>()

/**
 * Mengambil gambar/thumbnail terproteksi menggunakan header Authorization + apikey
 * (untuk admin) atau X-Gallery-Token (untuk galeri publik) dengan cache blob.
 */
export function useAuthMediaUrl(
  url: string | null,
  galleryToken?: string,
): {
  src: string | null
  loading: boolean
  error: boolean
} {
  const cacheKey = url ? `${galleryToken ? 'pub' : 'adm'}:${url}` : null
  const [src, setSrc] = useState<string | null>(() => (cacheKey ? blobCache.get(cacheKey) ?? null : null))
  const [loading, setLoading] = useState<boolean>(() => Boolean(cacheKey && !blobCache.has(cacheKey)))
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!url || !cacheKey) {
      setSrc(null)
      setLoading(false)
      setError(false)
      return
    }

    const cached = blobCache.get(cacheKey)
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
        const headers: Record<string, string> = {
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
        }
        if (galleryToken) {
          headers['X-Gallery-Token'] = galleryToken
        } else {
          const { data } = await supabase.auth.getSession()
          const token = data.session?.access_token
          if (token) headers.Authorization = `Bearer ${token}`
        }

        const cleanUrl = url.split('?')[0]
        const res = await fetch(cleanUrl, { headers })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        if (cancelled) return
        const objectUrl = URL.createObjectURL(blob)
        blobCache.set(cacheKey, objectUrl)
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
  }, [url, cacheKey, galleryToken])

  return { src, loading, error }
}
