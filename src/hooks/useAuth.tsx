import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isSessionError } from '@/lib/errors'
import { supabase, unwrap } from '@/lib/supabase'
import type { Profile } from '@/lib/types'

interface AuthState {
  session: Session | null
  loading: boolean
  profile: Profile | null
  /** Signed in with a password but two-step login is on and the code hasn't been entered yet. */
  needsMfa: boolean
  signOut: () => Promise<void>
  refreshProfile: () => void
}

const AuthContext = createContext<AuthState | null>(null)

/** Reads the assurance level from the current token (no network call). */
async function mfaPending(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error || !data) return false
  return data.currentLevel === 'aal1' && data.nextLevel === 'aal2'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionLoading, setSessionLoading] = useState(true)
  const [needsMfa, setNeedsMfa] = useState(false)
  const qc = useQueryClient()

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const { data, error } = await supabase.auth.getSession()
      let s = data.session
      // A session stored in the browser may belong to an account that no longer
      // exists, or have a refresh token the server has revoked. Check it with the
      // server once; if it's dead, clear it so the user lands on the sign-in page.
      if (error && isSessionError(error)) s = null
      if (s && navigator.onLine) {
        const check = await supabase.auth.getUser()
        if (check.error && (isSessionError(check.error) || check.error.status === 401 || check.error.status === 403)) s = null
      }
      if (!s && data.session) await supabase.auth.signOut({ scope: 'local' })
      const pending = s ? await mfaPending() : false
      if (!cancelled) {
        setSession(s)
        setNeedsMfa(pending)
        setSessionLoading(false)
      }
    })()
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (!s) {
        setNeedsMfa(false)
        qc.clear()
        return
      }
      // Defer: auth calls inside this callback can deadlock the client.
      setTimeout(() => {
        void mfaPending().then((pending) => {
          setNeedsMfa(pending)
          // The second step unlocks household data the password-only session couldn't read.
          if (event === 'MFA_CHALLENGE_VERIFIED' || !pending) void qc.invalidateQueries()
        })
      }, 0)
    })
    return () => {
      cancelled = true
      sub.subscription.unsubscribe()
    }
  }, [qc])

  const userId = session?.user.id
  const profileQuery = useQuery({
    queryKey: ['profile', userId],
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    queryFn: async () => unwrap<Profile | null>(await supabase.from('profiles').select('*').eq('id', userId!).maybeSingle()),
  })

  const value: AuthState = {
    session,
    loading: sessionLoading || (Boolean(userId) && profileQuery.isLoading),
    profile: profileQuery.data ?? null,
    needsMfa,
    signOut: async () => {
      await supabase.auth.signOut()
      qc.clear()
    },
    refreshProfile: () => void profileQuery.refetch(),
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
