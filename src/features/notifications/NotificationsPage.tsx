import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, CheckCheck, Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useOnline } from '@/hooks/useOnline'
import { addDaysISO, formatDate, todayISO, toISODate } from '@/lib/dates'
import { cn } from '@/lib/utils'
import type { NotificationCategory } from '@/lib/types'
import { CATEGORIES, CATEGORY_KEYS, useMarkRead, useNotifications } from './api'
import { NotificationList } from './NotificationList'

export default function NotificationsPage() {
  const list = useNotifications(200)
  const markRead = useMarkRead()
  const online = useOnline()
  const [cat, setCat] = useState<NotificationCategory | 'all'>('all')
  const [unreadOnly, setUnreadOnly] = useState(false)

  const groups = useMemo(() => {
    const rows = (list.data ?? []).filter((n) => (cat === 'all' || n.category === cat) && (!unreadOnly || !n.read_at))
    const today = todayISO()
    const yesterday = addDaysISO(today, -1)
    const out = new Map<string, typeof rows>()
    for (const n of rows) {
      const d = toISODate(new Date(n.created_at))
      const label = d === today ? 'Today' : d === yesterday ? 'Yesterday' : formatDate(d, 'EEEE d MMMM')
      out.set(label, [...(out.get(label) ?? []), n])
    }
    return [...out.entries()]
  }, [list.data, cat, unreadOnly])
  const unread = (list.data ?? []).filter((n) => !n.read_at).length

  return (
    <>
      <PageHeader
        title="Notifications"
        description="What’s happened in the house that involves you."
        actions={
          <>
            <Button variant="outline" asChild><Link to="/settings?tab=notifications"><Settings /> Settings</Link></Button>
            <Button variant="outline" disabled={!online || !unread || markRead.isPending} onClick={() => markRead.mutate({})}><CheckCheck /> Mark all read</Button>
          </>
        }
      />
      <div className="mb-5 flex flex-wrap gap-1.5">
        {(['all', ...CATEGORY_KEYS] as Array<NotificationCategory | 'all'>).map((c) => (
          <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={cn('rounded-full border px-2.5 py-1 text-xs font-medium', cat === c ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground')}>
            {c === 'all' ? 'Everything' : CATEGORIES[c].label}
          </button>
        ))}
        <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly((v) => !v)} className={cn('rounded-full border px-2.5 py-1 text-xs font-medium sm:ml-auto', unreadOnly ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground')}>
          Unread only{unread ? ` · ${unread}` : ''}
        </button>
      </div>
      {list.isLoading ? (
        <LoadingState rows={6} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState icon={Bell} title={unreadOnly ? 'No unread notifications' : 'No notifications yet'} description="You’ll be told when you owe money, get a chore, someone repays you, or there’s a new notice or repair." />
      ) : (
        <div className="space-y-5">
          {groups.map(([label, items]) => (
            <section key={label}>
              <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</h2>
              <Card className="gap-0 p-1.5">
                <NotificationList items={items} onOpen={(n) => !n.read_at && markRead.mutate({ ids: [n.id] })} />
              </Card>
            </section>
          ))}
        </div>
      )}
    </>
  )
}
