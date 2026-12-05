import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeftRight, Bell, BellRing, CalendarDays, ClipboardCheck, FileClock, Home, Megaphone, Receipt, ShieldAlert, Wrench, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { useReminders, type Reminder, type ReminderKind } from './useReminders'

const ICON: Record<ReminderKind, LucideIcon> = { chore: ClipboardCheck, bill: Receipt, rent: Home, debt: ArrowLeftRight, event: CalendarDays, repair: Wrench, notice: Megaphone, warranty: ShieldAlert, document: FileClock }
const TONE = { overdue: 'text-destructive bg-destructive/10', today: 'text-warning bg-warning/10', soon: 'text-info bg-info/10' }

export function ReminderList({ reminders, onNavigate, limit }: { reminders: Reminder[]; onNavigate?: () => void; limit?: number }) {
  return (
    <ul className="space-y-0.5">
      {reminders.slice(0, limit).map((r) => {
        const Icon = ICON[r.kind]
        return (
          <li key={r.key}>
            <Link to={r.to} onClick={onNavigate} className="flex items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted/50">
              <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full', TONE[r.tone])}><Icon className="size-3.5" /></span>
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

export function RemindersBell() {
  const { reminders } = useReminders()
  const [open, setOpen] = useState(false)
  const urgent = reminders.filter((r) => r.tone !== 'soon').length
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative rounded-full" aria-label={reminders.length ? `${reminders.length} reminders${urgent ? `, ${urgent} due now` : ''}` : 'Reminders'}>
          {urgent ? <BellRing /> : <Bell />}
          {reminders.length > 0 && (
            <span className={cn('absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-4', urgent ? 'bg-destructive text-white' : 'bg-primary text-primary-foreground')}>
              {reminders.length > 9 ? '9+' : reminders.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-2">
        <div className="flex items-center justify-between px-2 pb-1 pt-1">
          <p className="text-sm font-semibold">Reminders</p>
          <Link to="/calendar?view=agenda" onClick={() => setOpen(false)} className="text-xs text-primary hover:underline">Upcoming</Link>
        </div>
        {reminders.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">You’re all caught up.</p>
        ) : (
          <div className="max-h-[60dvh] overflow-y-auto">
            <ReminderList reminders={reminders} onNavigate={() => setOpen(false)} />
          </div>
        )}
        <p className="border-t px-2 pt-2 text-[11px] text-muted-foreground">Timing follows Settings → Reminders. Use “Add to my calendar” on the Calendar for phone alerts.</p>
      </PopoverContent>
    </Popover>
  )
}
