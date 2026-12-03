import { Component, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  message?: string
}

/**
 * Menangkap error render yang tidak terduga sehingga app menampilkan
 * pesan ramah alih-alih layar putih kosong.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message }
  }

  componentDidCatch(error: Error) {
    console.error('Render error:', error)
  }

  handleReload = () => {
    this.setState({ hasError: false, message: undefined })
    window.location.reload()
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-zinc-50 px-4">
          <div className="surface max-w-md p-6 text-center">
            <span className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-md bg-red-50 text-red-600">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <h1 className="text-base font-semibold text-zinc-900">
              Terjadi kesalahan di halaman
            </h1>
            <p className="mt-2 text-sm text-zinc-500">
              {this.state.message ||
                'Ada masalah saat menampilkan halaman. Silakan muat ulang.'}
            </p>
            <button onClick={this.handleReload} className="btn-primary mt-5 w-full">
              <RotateCcw className="h-4 w-4" />
              Muat Ulang
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
