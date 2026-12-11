export type AuthMode = 'signin' | 'signup'
export type AuthValues = { name: string; email: string; password: string }
export type AuthErrors = Partial<Record<keyof AuthValues, string>>

/** One `@`, something either side, and a dot in the domain. The server is the real judge. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * What is wrong with the form, field by field. An empty object means send it.
 *
 * The same rules the server enforces (`server/src/controllers/auth.controller.ts`),
 * checked here so someone hears about a typo before waiting on the network.
 */
export function validateAuth(mode: AuthMode, { name, email, password }: AuthValues): AuthErrors {
  const errors: AuthErrors = {}

  if (mode === 'signup' && !name.trim()) errors.name = 'Tell us what to call you'

  if (!email.trim()) errors.email = 'Enter your email'
  else if (!EMAIL.test(email.trim())) errors.email = 'Enter a valid email address'

  if (!password) errors.password = 'Enter your password'
  else if (password.length < 8) errors.password = 'Password must be at least 8 characters'

  return errors
}
