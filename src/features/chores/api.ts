/**
 * Chores, rotations, house events and comments. Everything lives under
 * ['house', householdId] so one write refreshes the board, the calendar,
 * the dashboard and the reminders together.
 */
import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bath, Brush, ClipboardList, CookingPot, Shirt, Sofa, Trash2, type LucideIcon } from 'lucide-react'
import { useHousehold } from '@/hooks/useHousehold'
import { rpc, useMut, useRow, useRows } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { daysUntil } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import type { Chore, ChoreCategory, ChoreRotation, ChoreStatus, Comment, HouseEvent, Priority } from '@/lib/types'

export function useHouseKey() {
  const { householdId } = useHousehold()
  return ['house', householdId] as const
}

export const CHORE_CATEGORIES: Record<ChoreCategory, { label: string; icon: LucideIcon; color: string }> = {
  kitchen: { label: 'Kitchen', icon: CookingPot, color: '#f59e0b' },
  bathroom: { label: 'Bathroom', icon: Bath, color: '#38bdf8' },
  living_room: { label: 'Living room', icon: Sofa, color: '#a78bfa' },
  garbage: { label: 'Garbage & recycling', icon: Trash2, color: '#84cc16' },
  floor: { label: 'Floors', icon: Brush, color: '#2dd4bf' },
  laundry: { label: 'Laundry', icon: Shirt, color: '#f472b6' },
  other: { label: 'Other', icon: ClipboardList, color: '#94a3b8' },
}
export const CHORE_CATEGORY_OPTIONS = Object.entries(CHORE_CATEGORIES).map(([value, c]) => ({ value, label: c.label }))

export const PRIORITY_OPTIONS: Array<{ value: Priority; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
]
export const priorityLabel = (p: Priority) => PRIORITY_OPTIONS.find((o) => o.value === p)?.label ?? p

export const CHORE_STATUS_LABEL: Record<ChoreStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
}

export const isOpen = (c: Pick<Chore, 'status'>) => c.status === 'todo' || c.status === 'in_progress'

/** Days until due for open chores (negative = overdue), otherwise null. */
export function choreDueIn(c: Pick<Chore, 'status' | 'due_date'>) {
  return isOpen(c) && c.due_date ? daysUntil(c.due_date) : null
}

/**
 * Brings rotations, repeating bills and automatic rent up to date. Runs once
 * when the app opens and then every 30 minutes while it stays open.
 */
export function useChoreSync() {
  const { householdId } = useHousehold()
  const online = useOnline()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['chore-sync', householdId],
    enabled: Boolean(householdId) && online,
    staleTime: 30 * 60_000,
    refetchInterval: 30 * 60_000,
    // Chore turns, repeating bills and automatic rent months, all brought up to date.
    queryFn: async () => {
      const [turns, money] = await Promise.all([
        rpc<number>('sync_chores', { p_household: householdId }),
        rpc<{ bills_created: number; bills_to_enter: number; rent_created: boolean }>('sync_household', { p_household: householdId }),
      ])
      return { turns, money: money.bills_created + money.bills_to_enter + (money.rent_created ? 1 : 0) }
    },
  })
  useEffect(() => {
    if (q.data?.turns) void qc.invalidateQueries({ queryKey: ['house', householdId] })
    if (q.data?.money) void qc.invalidateQueries({ queryKey: ['finance', householdId] })
  }, [q.data, q.dataUpdatedAt, qc, householdId])
}

export function useChores() {
  const key = useHouseKey()
  return useRows<Chore>([...key, 'chores'], () => supabase.from('chores').select('*').eq('household_id', key[1]).order('due_date', { ascending: true, nullsFirst: false }).order('created_at'), Boolean(key[1]))
}

export function useChore(id: string) {
  const key = useHouseKey()
  return useRow<Chore>([...key, 'chore', id], () => supabase.from('chores').select('*').eq('id', id).single(), Boolean(id))
}

export function useRotations() {
  const key = useHouseKey()
  return useRows<ChoreRotation>([...key, 'rotations'], () => supabase.from('v_chore_rotations').select('*').eq('household_id', key[1]).order('is_active', { ascending: false }).order('created_at'), Boolean(key[1]))
}

export function useEvents() {
  const key = useHouseKey()
  return useRows<HouseEvent>([...key, 'events'], () => supabase.from('house_events').select('*').eq('household_id', key[1]).order('start_at'), Boolean(key[1]))
}

export function useEvent(id: string) {
  const key = useHouseKey()
  return useRow<HouseEvent>([...key, 'event', id], () => supabase.from('house_events').select('*').eq('id', id).single(), Boolean(id))
}

export function useComments(targetType: Comment['target_type'], targetId: string) {
  const key = useHouseKey()
  return useRows<Comment>([...key, 'comments', targetType, targetId], () => supabase.from('comments').select('*').eq('target_type', targetType).eq('target_id', targetId).order('created_at'), Boolean(targetId))
}

/** A house mutation: calls an RPC and refreshes chores, events, comments and activity. */
export function useHouseRpc<V extends Record<string, unknown>, R = unknown>(fn: string, success?: string | ((r: R, v: V) => string), onSuccess?: (r: R, v: V) => void) {
  const key = useHouseKey()
  return useMut<V, R>((vars) => rpc<R>(fn, vars), { invalidate: [key, ['activity']], success, onSuccess })
}
