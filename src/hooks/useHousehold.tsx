/**
 * The signed-in user's household, its members and settings. A user
 * belongs to at most one active household (enforced in the database).
 */
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase, unwrap } from '@/lib/supabase'
import type { Household, HouseholdSettings, Member } from '@/lib/types'
import { useAuth } from './useAuth'

interface HouseholdState {
  isLoading: boolean
  error: unknown
  household: Household | null
  householdId: string
  settings: HouseholdSettings | null
  /** All members, including people who have left (for history). Sorted by sort_order. */
  allMembers: Member[]
  /** Active members only, in split order. */
  members: Member[]
  me: Member | null
  isOwner: boolean
  memberName: (id: string | null | undefined) => string
  member: (id: string | null | undefined) => Member | undefined
  refetch: () => void
}

const Ctx = createContext<HouseholdState | null>(null)

export const memberDisplayName = (m: Member | undefined) =>
  m?.profile ? (m.profile.display_name || m.profile.full_name || m.profile.email.split('@')[0]) : 'Former member'

export function HouseholdProvider({ children }: { children: ReactNode }) {
  const { session, needsMfa } = useAuth()
  const userId = session?.user.id

  const query = useQuery({
    queryKey: ['household', userId],
    // Household data stays locked until the two-step code is entered (the database enforces this too).
    enabled: Boolean(userId) && !needsMfa,
    staleTime: 60_000,
    queryFn: async () => {
      const mine = unwrap<Array<{ household_id: string }>>(
        await supabase.from('household_members').select('household_id').eq('user_id', userId!).eq('status', 'active').limit(1),
      )
      const householdId = mine[0]?.household_id
      if (!householdId) return null
      const [household, settings, members] = await Promise.all([
        supabase.from('households').select('*').eq('id', householdId).single().then(unwrap<Household>),
        supabase.from('household_settings').select('*').eq('household_id', householdId).maybeSingle().then(unwrap<HouseholdSettings | null>),
        supabase
          .from('household_members')
          .select('*, profile:profiles!household_members_user_id_fkey(id,email,full_name,display_name,phone)')
          .eq('household_id', householdId)
          .order('sort_order')
          .then(unwrap<Member[]>),
      ])
      return { household, settings, members }
    },
  })

  const allMembers = useMemo(() => query.data?.members ?? [], [query.data])
  const members = useMemo(() => allMembers.filter((m) => m.status === 'active'), [allMembers])
  const me = allMembers.find((m) => m.user_id === userId && m.status === 'active') ?? null
  const member = useCallback((id: string | null | undefined) => allMembers.find((m) => m.id === id), [allMembers])
  const memberName = useCallback((id: string | null | undefined) => (id ? memberDisplayName(member(id)) : '—'), [member])

  const value: HouseholdState = {
    isLoading: query.isLoading,
    error: query.error,
    household: query.data?.household ?? null,
    householdId: query.data?.household.id ?? '',
    settings: query.data?.settings ?? null,
    allMembers,
    members,
    me,
    isOwner: me?.role === 'owner',
    memberName,
    member,
    refetch: () => void query.refetch(),
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useHousehold() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useHousehold must be used within HouseholdProvider')
  return ctx
}
