import { Suspense, useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'

import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Header } from '@/components/layout/Header'
import { LiquidGlassFilter } from '@/components/layout/LiquidGlassFilter'
import { UploadChip } from '@/features/watch/UploadChip'
import { SignInPage, SignUpPage } from '@/pages/AuthPages'
import { LandingPage } from '@/pages/LandingPage'
import { RequireAuth } from '@/pages/RequireAuth'
import { useLiquidPointer } from '@/hooks/useLiquidPointer'
import { useSmoothScroll } from '@/hooks/useSmoothScroll'
import { lazyChunk } from '@/lib/lazyChunk'
import { NotFoundPage } from '@/pages/NotFoundPage'

/*
 * The hub is the whole app — the 3D room, every activity — and a visitor
 * reading the landing page or typing a password needs none of it. Loaded on
 * its own, so those pages arrive in a fraction of the bytes; fetched quietly
 * while someone is signing in, so it is already here when they finish.
 */
const loadDashboard = () => import('@/pages/DashboardPage').then((module) => ({ default: module.DashboardPage }))
const DashboardPage = lazyChunk(loadDashboard)

export default function App() {
  /* One listener for every liquid-glass control on the page. */
  useLiquidPointer()
  const { pathname } = useLocation()

  /*
   * The hub paints its own full-screen world, so anything behind it would be
   * an animating surface nobody can see — and it would have to share frames
   * with the hub's own canvas and particle field.
   */
  const onHub = pathname.startsWith('/dashboard')

  /* Smooth scrolling is for the pages that scroll. The hub is a fixed screen,
     and an animation loop running every frame behind it — for nothing — is
     battery and dropped frames on a phone. */
  useSmoothScroll(!onHub)

  const signingIn = pathname === '/signin' || pathname === '/signup'
  useEffect(() => {
    if (!signingIn) return
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1200))
    idle(() => void loadDashboard().catch(() => undefined))
  }, [signingIn])

  /*
   * Everything that is not the hub is dark now.
   *
   * This used to be two skins: cinematic dark for the marketing page, an
   * off-white neon canvas for auth. That split stopped making sense once the
   * landing page became the lit room and the black silk behind it — signing up
   * threw the visitor from that into a bright page belonging to a different
   * product. Auth is the step immediately after the landing's call to action,
   * so it now inherits the same material.
   *
   * Keyed off "not the hub" rather than off `/` specifically, because the
   * catch-all route renders the landing page at unknown paths too — testing
   * for the exact path left those rendering the dark page over the light
   * backdrop.
   */
  const dark = !onHub

  return (
    <div className={dark ? 'relative min-h-svh bg-void' : 'relative min-h-svh'}>
      <LiquidGlassFilter />
      {/* Not on the hub: it is a full-screen room with its own controls at
          every edge, and a bar across the top only covered them. Your account
          lives in the hub's Settings instead. */}
      {!onHub && <Header />}

      {/*
        The last line of defence.
        Any render error that gets past a feature's own boundary would
        otherwise unmount the entire application to a black page with no way
        back. Keyed on the path so navigating away clears it.
      */}
      <ErrorBoundary
        resetKey={pathname}
        fallback={(error, reset) => (
          <div className="grid min-h-svh place-items-center p-6">
            <div className="max-w-sm text-center">
              <h1 className="font-display text-[1.4rem] font-semibold text-chalk">
                Something broke on this screen
              </h1>
              <p className="mt-2 text-[0.9rem] leading-relaxed text-mist">
                {error.message || 'An unexpected error stopped the page from rendering.'}
              </p>
              <button
                type="button"
                onClick={reset}
                className="mt-5 rounded-full bg-chalk px-4 py-2.5 text-[0.85rem] font-medium text-void"
              >
                Try again
              </button>
            </div>
          </div>
        )}
      >
      <Suspense fallback={<div className="min-h-svh bg-void" />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/signin" element={<SignInPage />} />
        <Route path="/signup" element={<SignUpPage />} />
        {/* Protected: everything nested here needs a signed-in user. */}
        <Route element={<RequireAuth />}>
          {/* Nested and dynamic: the room and the open activity are part of the address.
              One page draws all three, so moving between them keeps the room connected. */}
          <Route path="/dashboard" element={<DashboardPage />}>
            <Route path=":roomId" element={null}>
              <Route path=":activity" element={null} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>
      <UploadChip />
    </div>
  )
}
