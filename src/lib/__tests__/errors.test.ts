import { describe, expect, it } from 'vitest'
import { isSessionError } from '../errors'

describe('isSessionError', () => {
  it('spots dead logins from Supabase Auth and PostgREST', () => {
    expect(isSessionError({ name: 'AuthApiError', status: 400, code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' })).toBe(true)
    expect(isSessionError({ name: 'AuthApiError', status: 403, code: 'user_not_found', message: 'User from sub claim in JWT does not exist' })).toBe(true)
    expect(isSessionError({ name: 'AuthSessionMissingError', message: 'Auth session missing!' })).toBe(true)
    expect(isSessionError({ code: 'PGRST303', message: 'JWT expired' })).toBe(true)
  })

  it('leaves ordinary errors alone', () => {
    expect(isSessionError({ code: '42501', message: 'You are not a member of this household.' })).toBe(false)
    expect(isSessionError({ code: '22023', message: 'Give the event a title.' })).toBe(false)
    expect(isSessionError(new Error('Failed to fetch'))).toBe(false)
    expect(isSessionError(null)).toBe(false)
  })
})
