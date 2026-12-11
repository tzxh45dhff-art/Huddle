/** Integration test: the router, the sign-in guard and the dynamic routes working together. */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom'

import { AuthContext, type AuthState } from '@/features/auth/AuthContext'
import { dashboardPath, fromOldLink } from '@/lib/routes'
import { RequireAuth } from '@/pages/RequireAuth'

/** A stand-in dashboard that prints what it was given. */
function Dashboard() {
  const { roomId, activity } = useParams()
  const { pathname } = useLocation()
  return <p>{`room=${roomId ?? '-'} activity=${activity ?? '-'} at ${pathname}`}</p>
}

const visit = (address: string, signedIn: boolean) => {
  const auth = {
    user: signedIn ? { id: 'u1', name: 'Aditi', email: 'aditi@example.com' } : null,
    loading: false,
  } as AuthState

  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route path="/dashboard" element={<Dashboard />}>
              <Route path=":roomId" element={null}>
                <Route path=":activity" element={null} />
              </Route>
            </Route>
          </Route>
          <Route path="/signin" element={<p>Sign in page</p>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('protected, nested, dynamic routes', () => {
  it('sends a signed-out visitor to sign in', () => {
    visit('/dashboard/abc/watch', false)
    expect(screen.getByText('Sign in page')).toBeInTheDocument()
  })

  it('reads the room and activity from the address', () => {
    visit('/dashboard/abc/watch', true)
    expect(screen.getByText('room=abc activity=watch at /dashboard/abc/watch')).toBeInTheDocument()
  })

  it('moves an old ?room= link to the new address', () => {
    visit('/dashboard?room=abc&activity=music', true)
    expect(screen.getByText('room=abc activity=music at /dashboard/abc/music')).toBeInTheDocument()
  })
})

describe('building addresses', () => {
  it('builds each level', () => {
    expect(dashboardPath()).toBe('/dashboard')
    expect(dashboardPath('abc')).toBe('/dashboard/abc')
    expect(dashboardPath('abc', 'study')).toBe('/dashboard/abc/study')
  })

  it('keeps other settings when converting an old link', () => {
    expect(fromOldLink('?room=abc&activity=games&game=wordle')).toBe('/dashboard/abc/games?game=wordle')
    expect(fromOldLink('')).toBeNull()
  })
})
