/**
 * In-app notifications: your own rows only (RLS), kept live over Supabase
 * Realtime, mirrored onto the app icon badge where the platform supports it.
 */
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Bell, CalendarDays, ClipboardCheck, HandCoins, Home, Megaphone, Wrench, type LucideIcon } from 'lucide-react'
import { useHousehold } from '@/hooks/useHousehold'
import { rpc, useMut, useRows } from '@/hooks/useData'
import { supabase } from '@/lib/supabase'
import type { AppNotification, NotificationCategory } from '@/lib/types'

export const CATEGORIES: Record<NotificationCategory, { label: string; hint: string; icon: LucideIcon }> = {
  money: { label: 'Money', hint: 'New bills, what you owe, repayments, the landlord being paid', icon: HandCoins },
  chores: { label: 'Chores', hint: 'Your turns, chores given to you, someone covering for you', icon: ClipboardCheck },
  notices: { label: 'Notice board', hint: 'New notices and comments on them', icon: Megaphone },
  events: { label: 'Calendar', hint: 'New house events', icon: CalendarDays },
  repairs: { label: 'Repairs', hint: 'Repairs reported, visits booked, fixes', icon: Wrench },
  house: { label: 'House', hint: 'Remarks, people joining or leaving, tests', icon: Home },
}
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as NotificationCategory[]
export const categoryIcon = (c: string): LucideIcon => CATEGORIES[c as NotificationCategory]?.icon ?? Bell

export function useNotificationsKey() {
  const { me } = useHousehold()
  return ['notifications', me?.id ?? ''] as const
}

export function useNotifications(limit = 100) {
  const key = useNotificationsKey()
  return useRows<AppNotification>([...key, limit], () => supabase.from('notifications').select('*').eq('member_id', key[1]).order('created_at', { ascending: false }).limit(limit), Boolean(key[1]))
}

export function useUnreadCount() {
  const list = useNotifications()
  return (list.data ?? []).filter((n) => !n.read_at).length
}

export function useMarkRead() {
  const { householdId } = useHousehold()
  const key = useNotificationsKey()
  return useMut<{ ids?: string[] }, number>(({ ids }) => rpc<number>('mark_notifications_read', { p_household: householdId, p_ids: ids ?? null }), { invalidate: [key] })
}

/** Keeps the bell live, and shows the unread count on the installed app's icon. */
export function useNotificationsLive() {
  const { me } = useHousehold()
  const qc = useQueryClient()
  const unread = useUnreadCount()

  useEffect(() => {
    if (!me?.id) return
    const channel = supabase
      .channel(`notifications:${me.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `member_id=eq.${me.id}` }, () => {
        void qc.invalidateQueries({ queryKey: ['notifications', me.id] })
        // Whatever caused it changed shared data too.
        void qc.invalidateQueries({ queryKey: ['house'] })
        void qc.invalidateQueries({ queryKey: ['finance'] })
      })
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [me?.id, qc])

  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
    if (!nav.setAppBadge) return
    void (unread > 0 ? nav.setAppBadge(unread) : nav.clearAppBadge?.())?.catch(() => undefined)
  }, [unread])
}
