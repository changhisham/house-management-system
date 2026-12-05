import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, unwrap } from '@/lib/supabase'
import type { Profile } from '@/lib/types'

interface PermissionGrant {
  permission: string
  property_id: string | null
}

interface AuthState {
  session: Session | null
  loading: boolean
  profile: Profile | null
  roles: string[]
  grants: PermissionGrant[]
  /** Client-side gate for UI only. The database enforces every permission. */
  can: (permission: string, propertyId?: string | null) => boolean
  signOut: () => Promise<void>
  refresh: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionLoading, setSessionLoading] = useState(true)
  const qc = useQueryClient()

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setSessionLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      if (!s) qc.clear()
    })
    return () => sub.subscription.unsubscribe()
  }, [qc])

  const userId = session?.user.id
  const accessQuery = useQuery({
    queryKey: ['auth', 'access', userId],
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [profile, grants, roles] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId!).maybeSingle().then(unwrap<Profile | null>),
        supabase.rpc('my_permissions').then(unwrap<PermissionGrant[]>),
        supabase
          .from('role_assignments')
          .select('roles(key)')
          .eq('profile_id', userId!)
          .then(unwrap<Array<{ roles: { key: string } | null }>>),
      ])
      void supabase.rpc('touch_last_seen')
      return { profile, grants: grants ?? [], roles: roles.map((r) => r.roles?.key).filter(Boolean) as string[] }
    },
  })

  const grants = useMemo(() => accessQuery.data?.grants ?? [], [accessQuery.data])
  const can = useCallback(
    (permission: string, propertyId?: string | null) =>
      grants.some((g) => g.permission === permission && (g.property_id === null || !propertyId || g.property_id === propertyId)),
    [grants],
  )

  const value: AuthState = {
    session,
    loading: sessionLoading || (Boolean(userId) && accessQuery.isLoading),
    profile: accessQuery.data?.profile ?? null,
    roles: accessQuery.data?.roles ?? [],
    grants,
    can,
    signOut: async () => {
      await supabase.auth.signOut()
      qc.clear()
    },
    refresh: () => void accessQuery.refetch(),
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
