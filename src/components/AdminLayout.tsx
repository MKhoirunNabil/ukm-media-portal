import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { LayoutGrid, FolderKanban, Settings, LogOut, Upload } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { setAuthToken } from '../lib/authToken'
import { Spinner } from './Toast'

interface AdminLayoutProps {
  children: ReactNode
}

const NAV = [
  { to: '/admin/media', label: 'Media', icon: LayoutGrid },
  { to: '/admin/collections', label: 'Sesi Acara', icon: FolderKanban },
  { to: '/admin/settings', label: 'Pengaturan', icon: Settings },
]

export function AdminLayout({ children }: AdminLayoutProps) {
  const navigate = useNavigate()
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    let cancelled = false
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      setAuthToken(data.session?.access_token ?? null)
      if (!data.session) {
        navigate('/admin/login', { replace: true })
      } else {
        setChecking(false)
      }
    })
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setAuthToken(session?.access_token ?? null)
      if (!session) navigate('/admin/login', { replace: true })
    })
    return () => {
      cancelled = true
      authListener.subscription.unsubscribe()
    }
  }, [navigate])

  const handleLogout = async () => {
    await supabase.auth.signOut()
    navigate('/admin/login', { replace: true })
  }

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50">
        <Spinner className="h-6 w-6 text-zinc-500" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-zinc-50">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-56 border-r border-zinc-200 bg-white md:flex md:flex-col">
        <div className="flex h-14 items-center gap-2 border-b border-zinc-200 px-5">
          <Upload className="h-4 w-4 text-zinc-700" />
          <span className="text-sm font-semibold tracking-tight text-zinc-900">UKM Event Media</span>
        </div>
        <nav className="flex-1 space-y-0.5 p-3">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-zinc-100 text-zinc-900'
                    : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
                }`
              }
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-zinc-200 p-3">
          <button onClick={handleLogout} className="btn-secondary w-full">
            <LogOut className="h-4 w-4" />
            Keluar
          </button>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-zinc-200 bg-white px-4 md:hidden">
        <span className="text-sm font-semibold tracking-tight text-zinc-900">UKM Event Media</span>
        <button onClick={handleLogout} aria-label="Keluar" className="rounded p-2 text-zinc-500 hover:bg-zinc-100">
          <LogOut className="h-4 w-4" />
        </button>
      </header>
      <nav className="sticky top-14 z-20 flex gap-1 overflow-x-auto border-b border-zinc-200 bg-white px-3 py-2 md:hidden">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              `flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-zinc-100 text-zinc-900'
                  : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
              }`
            }
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </NavLink>
        ))}
      </nav>

      <main className="md:pl-56">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
      </main>
    </div>
  )
}

export function AdminPageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-xl font-semibold tracking-tight text-zinc-900">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-zinc-500">{subtitle}</p>}
    </div>
  )
}
