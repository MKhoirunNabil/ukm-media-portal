import { Routes, Route, Navigate } from 'react-router-dom'
import { ToastProvider } from './components/Toast'
import { ErrorBoundary } from './components/ErrorBoundary'
import Home from './pages/Home'
import Gallery from './pages/Gallery'
import AdminLogin from './pages/AdminLogin'
import AdminMedia from './pages/admin/AdminMedia'
import AdminCollections from './pages/admin/AdminCollections'
import AdminSettings from './pages/admin/AdminSettings'
import AdminDriveCallback from './pages/admin/AdminDriveCallback'
import { AdminLayout } from './components/AdminLayout'

export default function App() {
  return (
    <ErrorBoundary>
    <ToastProvider>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/gallery" element={<Gallery />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route
          path="/admin/media"
          element={
            <AdminLayout>
              <AdminMedia />
            </AdminLayout>
          }
        />
        <Route
          path="/admin/collections"
          element={
            <AdminLayout>
              <AdminCollections />
            </AdminLayout>
          }
        />
        <Route
          path="/admin/settings"
          element={
            <AdminLayout>
              <AdminSettings />
            </AdminLayout>
          }
        />
        <Route
          path="/admin/settings/drive/callback"
          element={
            <AdminLayout>
              <AdminDriveCallback />
            </AdminLayout>
          }
        />
        <Route
          path="/functions/google-oauth/callback"
          element={
            <AdminLayout>
              <AdminDriveCallback />
            </AdminLayout>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ToastProvider>
    </ErrorBoundary>
  )
}
