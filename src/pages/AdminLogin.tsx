import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogIn, Mail, Lock } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useToast } from '../components/Toast'

export default function AdminLogin() {
  const navigate = useNavigate()
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !password) {
      toast.show('error', 'Masukkan email dan kata sandi.')
      return
    }
    setLoading(true)
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (error) {
        toast.show('error', error.message === 'Invalid login credentials' ? 'Email atau kata sandi salah.' : error.message)
        return
      }
      toast.show('success', 'Berhasil masuk.')
      navigate('/admin/media', { replace: true })
    } catch (err) {
      toast.show('error', err instanceof Error ? err.message : 'Masuk gagal. Silakan coba lagi.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="surface p-6">
          <header className="mb-6 text-center">
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900">
              Panel Admin
            </h1>
            <p className="mt-1 text-sm text-zinc-500">Masuk untuk mengelola media acara.</p>
          </header>

          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="label" htmlFor="email">
                Email
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  id="email"
                  type="email"
                  autoComplete="username"
                  className="input pl-9"
                  placeholder="admin@organisasi.id"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className="label" htmlFor="password">
                Kata Sandi
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  className="input pl-9"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn-primary w-full disabled:opacity-60">
              <LogIn className="h-4 w-4" />
              {loading ? 'Memproses…' : 'Masuk'}
            </button>
          </form>
        </div>
        <p className="mt-4 text-center text-xs text-zinc-400">
          Akun admin dikeluarkan oleh panitia UKM.
        </p>
      </div>
    </div>
  )
}
