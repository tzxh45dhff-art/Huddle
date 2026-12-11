/** Unit test: the sign-in rules, on their own, with no screen involved. */
import { validateAuth } from '@/features/auth/validate'

const good = { name: 'Aditi', email: 'aditi@example.com', password: 'longenough' }

describe('validateAuth', () => {
  it('accepts a complete form', () => {
    expect(validateAuth('signup', good)).toEqual({})
  })

  it('asks for every missing field', () => {
    expect(validateAuth('signup', { name: '', email: '', password: '' })).toEqual({
      name: 'Tell us what to call you',
      email: 'Enter your email',
      password: 'Enter your password',
    })
  })

  it('rejects a badly formed email and a short password', () => {
    expect(validateAuth('signin', { ...good, email: 'aditi@', password: '123' })).toEqual({
      email: 'Enter a valid email address',
      password: 'Password must be at least 8 characters',
    })
  })

  it('does not ask for a name when signing in', () => {
    expect(validateAuth('signin', { ...good, name: '' })).toEqual({})
  })
})
