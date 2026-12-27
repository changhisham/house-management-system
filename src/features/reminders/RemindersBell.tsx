import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftRight, Bell, BellRing, CalendarDays, CheckCheck, ClipboardCheck, FileClock, Home, Megaphone, Receipt, ShieldAlert, Wrench, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { useMarkRead, useNotifications } from '@/features/notifications/api'
import { NotificationList } from '@/features/notifications/NotificationList'
import { useReminders, type Reminder, type ReminderKind } from './useReminders'

const ICON: Record<ReminderKind, LucideIcon> = { chore: ClipboardCheck, bill: Receipt, rent: Home, debt: ArrowLeftRight, event: CalendarDays, repair: Wrench, notice: Megaphone, warranty: ShieldAlert, document: FileClock }
const TONE = { overdue: 'text-destructive', today: 'text-warning', soon: 'text-muted-foreground' }

export function ReminderList({ reminders, onNavigate, limit }: { reminders: Reminder[]; onNavigate?: () => void; limit?: number }) {
  return (
    <ul>
      {reminders.slice(0, limit).map((r) => {
        const Icon = ICON[r.kind]
        return (
          <li key={r.key}>
            <Link to={r.to} onClick={onNavigate} className="flex items-start gap-3 rounded-lg px-3 py-2 hover:bg-muted">
              <Icon className={cn('mt-0.5 size-4 shrink-0', TONE[r.tone])} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{r.title}</span>
                <span className={cn('block truncate text-xs', r.tone === 'overdue' ? 'text-destructive' : r.tone === 'today' ? 'text-warning' : 'text-muted-foreground')}>{r.detail}</span>
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

/** The header bell: what happened (notifications) and what's coming up (reminders). */
export function RemindersBell() {
  const { reminders } = useReminders()
  const notifications = useNotifications()
  const markRead = useMarkRead()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'updates' | 'reminders'>('updates')
  const unread = (notifications.data ?? []).filter((n) => !n.read_at)
  const urgent = reminders.filter((r) => r.tone !== 'soon').length
  const badge = unread.length + urgent

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) setTab(unread.length || !reminders.length ? 'updates' : 'reminders')
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${unread.length ? `, ${unread.length} unread` : ''}${urgent ? `, ${urgent} reminders due` : ''}`}>
          {badge ? <BellRing /> : <Bell />}
          {badge > 0 && (
            <span className={cn('absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full px-1 ring-2 ring-background text-[10px] font-semibold leading-4', unread.length ? 'bg-primary text-primary-foreground' : 'bg-destructive text-white')}>
              {badge > 9 ? '9+' : badge}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} collisionPadding={16} className="w-[calc(100vw-2rem)] gap-0 p-0 sm:w-96">
        <div className="flex items-center justify-between gap-2 border-b px-3 pt-1.5">
          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <TabsList className="border-b-0">
              <TabsTrigger value="updates" className="text-sm">Updates{unread.length ? ` (${unread.length})` : ''}</TabsTrigger>
              <TabsTrigger value="reminders" className="text-sm">Reminders{reminders.length ? ` (${reminders.length})` : ''}</TabsTrigger>
            </TabsList>
          </Tabs>
          {tab === 'updates' && unread.length > 0 && (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => markRead.mutate({})} disabled={markRead.isPending}><CheckCheck /> Mark all read</Button>
          )}
        </div>
        <div className="max-h-[60dvh] overflow-y-auto py-1.5">
          {tab === 'updates' ? (
            (notifications.data ?? []).length === 0 ? (
              <p className="px-3 py-5 text-sm text-muted-foreground">Nothing yet. You’ll hear about money, chores, notices and repairs here.</p>
            ) : (
              <NotificationList compact items={(notifications.data ?? []).slice(0, 15)} onOpen={(n) => { if (!n.read_at) markRead.mutate({ ids: [n.id] }); setOpen(false) }} />
            )
          ) : reminders.length === 0 ? (
            <p className="px-3 py-5 text-sm text-muted-foreground">You’re all caught up.</p>
          ) : (
            <ReminderList reminders={reminders} onNavigate={() => setOpen(false)} />
          )}
        </div>
        <div className="flex items-center justify-between border-t px-3 py-2.5 text-xs">
          <Link to={tab === 'updates' ? '/notifications' : '/calendar?view=agenda'} onClick={() => setOpen(false)} className="text-primary hover:underline">{tab === 'updates' ? 'All notifications' : 'Upcoming'}</Link>
          <Link to="/settings?tab=notifications" onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">Settings</Link>
        </div>
      </PopoverContent>
    </Popover>
  )
}
