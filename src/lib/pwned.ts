/**
 * Has this password appeared in a known data breach? Uses Have I Been
 * Pwned's k-anonymity range API: only the first 5 characters of the
 * password's SHA-1 hash leave the browser, never the password itself, and
 * responses are padded so the reply size reveals nothing either.
 *
 * It fails open: if the service can't be reached, sign-up still works
 * (Supabase's own length and character rules still apply).
 */
const RANGE_URL = 'https://api.pwnedpasswords.com/range/'

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
}

/** How many times the password appears in breaches; 0 if never; null if the check couldn't run. */
export async function breachCount(password: string, fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<number | null> {
  try {
    const hash = await sha1Hex(password)
    const prefix = hash.slice(0, 5)
    const suffix = hash.slice(5)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const res = await fetchImpl(RANGE_URL + prefix, { headers: { 'Add-Padding': 'true' }, signal: ctrl.signal }).finally(() => clearTimeout(timer))
    if (!res.ok) return null
    for (const line of (await res.text()).split('\n')) {
      const [s, count] = line.trim().split(':')
      if (s === suffix) return Number(count) || 0
    }
    return 0
  } catch {
    return null
  }
}

export const breachMessage = (n: number) =>
  `This password has appeared in ${n.toLocaleString('en-MY')} data breach${n === 1 ? '' : 'es'}, so it’s easy to guess. Choose a different one.`
