import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'

import { useAuth } from '@/features/auth/AuthContext'
import { fromOldLink } from '@/lib/routes'

/**
 * Gate for signed-in pages.
 *
 * Used as a layout route: every route nested inside it is protected, and
 * `<Outlet />` is where the matching one is drawn.
 *
 * Renders nothing while the first `/auth/me` check is in flight — redirecting
 * during that window would bounce a signed-in user to the sign-in screen on
 * every refresh.
 */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return <div className="min-h-svh" aria-busy="true" />
  }

  if (!user) {
    return <Navigate to="/signin" replace state={{ from: location.pathname }} />
  }

  const moved = location.pathname === '/dashboard' ? fromOldLink(location.search) : null
  if (moved) return <Navigate to={moved} replace />

  return <>{children ?? <Outlet />}</>
}
