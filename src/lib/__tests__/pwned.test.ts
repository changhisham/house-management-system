import { describe, expect, it, vi } from 'vitest'
import { breachCount } from '../pwned'

// SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
const reply = (body: string, ok = true) => vi.fn(async () => new Response(body, { status: ok ? 200 : 503 })) as unknown as typeof fetch

describe('breachCount', () => {
  it('sends only the first 5 hash characters and finds the match', async () => {
    const f = reply('0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:9659365\r\n011053FD0102E94D6AE2F8B83D76FAF94F6:0')
    expect(await breachCount('password', f)).toBe(9659365)
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(url).toBe('https://api.pwnedpasswords.com/range/5BAA6')
    expect(url.split('/range/')[1]).toMatch(/^[0-9A-F]{5}$/)
    expect((init.headers as Record<string, string>)['Add-Padding']).toBe('true')
  })

  it('returns 0 when the password isn’t in the list (padding lines count 0)', async () => {
    expect(await breachCount('password', reply('0018A45C4D1DEF81644B54AB7F969B88D65:0'))).toBe(0)
  })

  it('fails open when the service is down or unreachable', async () => {
    expect(await breachCount('password', reply('', false))).toBeNull()
    expect(await breachCount('password', vi.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch)).toBeNull()
  })
})
