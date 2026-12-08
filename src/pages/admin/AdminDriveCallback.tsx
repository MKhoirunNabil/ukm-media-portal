import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { completeOAuthCallback } from '../../lib/api'
import { useToast, Spinner } from '../../components/Toast'

/**
 * Menerima redirect dari Google OAuth (?code=... atau ?error=...),
 * lalu mengirimkan `code` ke Edge Function `google-oauth` dengan JWT admin
 * agar token Drive disimpan dengan aman di Supabase.
 */
export default function AdminDriveCallback() {
  const navigate = useNavigate()
  const toast = useToast()
  const ranRef = useRef(false)

  useEffect(() => {
    if (ranRef.current) return
    ranRef.current = true

    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const oauthError = params.get('error')

    if (oauthError || !code) {
      navigate('/admin/settings?error=oauth', { replace: true })
      return
    }

    completeOAuthCallback(code)
      .then(() => {
        navigate('/admin/settings?connected=1', { replace: true })
      })
      .catch((err: unknown) => {
        toast.show(
          'error',
          err instanceof Error ? err.message : 'Gagal menyelesaikan otorisasi Google Drive.',
        )
        navigate('/admin/settings?error=oauth', { replace: true })
      })
  }, [navigate, toast])

  return (
    <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
      <Spinner className="h-6 w-6 text-zinc-500" />
      <p className="text-sm font-medium text-zinc-700">Menghubungkan akun Google Drive…</p>
      <p className="text-xs text-zinc-500">Mohon tunggu sebentar, Anda akan diarahkan kembali.</p>
    </div>
  )
}
