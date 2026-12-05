/**
 * Map database / API errors to safe, human-readable messages.
 * Messages raised deliberately by HomeBase database functions (validation,
 * immutability, permission) are safe to show verbatim. Anything else is
 * replaced by a generic message so internals never leak to the UI.
 */
interface ApiError {
  message?: string
  code?: string
  details?: string
  status?: number
}

const SAFE_CODES = new Set(['22023', '55000', '42501', 'P0002', '23P01', '28000'])

export function friendlyError(err: unknown): string {
  if (!err) return 'Something went wrong.'
  if (typeof err === 'string') return err
  const e = err as ApiError
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'You are offline. Reconnect to save changes.'
  }
  if (e.code && SAFE_CODES.has(e.code) && e.message) return e.message
  switch (e.code) {
    case '23505':
      return 'A record with these details already exists.'
    case '23503':
      return 'This record is linked to other records and cannot be removed. Archive it instead.'
    case '23514':
      return e.message?.includes('violates check constraint') ? 'Some values are invalid. Please review the form.' : (e.message ?? 'Invalid values.')
    case '42501':
    case 'PGRST301':
      return 'You do not have permission to do that.'
    case 'PGRST116':
      return 'Record not found.'
  }
  // Supabase Auth errors carry user-safe messages (e.g. "Email logins are disabled")
  if ((err as { name?: string }).name === 'AuthApiError' && e.message) {
    return e.message === 'Invalid login credentials' ? 'Incorrect email or password.' : e.message
  }
  if (e.message?.includes('row-level security')) return 'You do not have permission to do that.'
  if (e.message?.includes('Failed to fetch')) return 'Network error. Check your connection and try again.'
  if (e.message && /^(Invalid login credentials|Email not confirmed|Password should|New password should|User already registered|Auth session missing)/.test(e.message)) {
    return e.message
  }
  if (err instanceof Error && err.message && !('code' in (err as object))) return err.message
  return 'Something went wrong. Please try again.'
}

/**
 * True when an error means the stored login is no longer valid: the refresh
 * token was rejected, the token expired and can't be renewed, or the account
 * behind it no longer exists. The right response is to sign in again.
 */
export function isSessionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as ApiError & { name?: string; __isAuthError?: boolean }
  if (e.name === 'AuthSessionMissingError') return true
  if (e.code === 'PGRST301' || e.code === 'PGRST302' || e.code === 'PGRST303' || e.code === 'refresh_token_not_found' || e.code === 'user_not_found' || e.code === 'session_not_found' || e.code === 'bad_jwt') return true
  const msg = e.message ?? ''
  return /refresh token|jwt expired|invalid jwt|user from sub claim|session.*(not found|missing)/i.test(msg)
}
