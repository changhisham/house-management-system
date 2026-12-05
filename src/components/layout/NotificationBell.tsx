import { useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Bell, CheckCheck } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAuth } from '@/hooks/useAuth'
import { useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatRelative } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import type { NotificationRow } from '@/lib/types'
import { cn } from '@/lib/utils'

const REFRESH_MS = 10 * 60_000

export function useNotificationRefresh() {
  const { propertyId } = useProperty()
  const { session } = useAuth()
  const qc = useQueryClient()
  useEffect(() => {
    if (!propertyId || !session) return
    const run = async () => {
      if (!navigator.onLine) return
      const { data } = await supabase.rpc('refresh_notifications', { p_property_id: propertyId })
      if (data) qc.invalidateQueries({ queryKey: ['notifications'] })
    }
    void run()
    const t = setInterval(run, REFRESH_MS)
    return () => clearInterval(t)
  }, [propertyId, session, qc])
}

export function NotificationBell() {
  const { session } = useAuth()
  const navigate = useNavigate()
  const uid = session?.user.id
  const list = useRows<NotificationRow>(
    ['notifications', uid, 'recent'],
    () => supabase.from('notifications').select('*').eq('profile_id', uid!).order('created_at', { ascending: false }).limit(8),
    Boolean(uid),
  )
  const unread = useRows<{ id: string }>(
    ['notifications', uid, 'unread'],
    () => supabase.from('notifications').select('id').eq('profile_id', uid!).is('read_at', null).limit(100),
    Boolean(uid),
  )
  const markAll = useMut(
    async () => {
      const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('profile_id', uid!).is('read_at', null)
      if (error) throw error
    },
    { invalidate: [['notifications']] },
  )
  const open = async (n: NotificationRow) => {
    if (!n.read_at) {
      await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id)
      void list.refetch()
      void unread.refetch()
    }
    if (n.link) navigate(n.link)
  }
  const count = unread.data?.length ?? 0

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${count ? `, ${count} unread` : ''}`}>
          <Bell />
          {count > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,360px)] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2.5">
          <p className="text-sm font-semibold">Notifications</p>
          <Button size="xs" variant="ghost" disabled={!count || markAll.isPending} onClick={() => markAll.mutate(undefined)}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <div className="max-h-96 overflow-y-auto">
          {(list.data?.length ?? 0) === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">You’re all caught up.</p>
          ) : (
            list.data!.map((n) => (
              <button key={n.id} type="button" onClick={() => open(n)} className="flex w-full gap-2.5 border-b px-3 py-2.5 text-left last:border-0 hover:bg-muted/50">
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-primary')} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{n.title}</span>
                  {n.body && <span className="block truncate text-xs text-muted-foreground">{n.body}</span>}
                  <span className="text-[11px] text-muted-foreground">{formatRelative(n.created_at)}</span>
                </span>
              </button>
            ))
          )}
        </div>
        <Link to="/notifications" className="block border-t px-3 py-2 text-center text-xs font-medium text-primary hover:underline">
          View all notifications
        </Link>
      </PopoverContent>
    </Popover>
  )
}
