import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { addMonths, format } from 'date-fns'
import { CalendarDays, CalendarPlus, Check, ChevronLeft, ChevronRight, Download, List, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { addDaysISO, formatDate, parseDate, startOfMonthISO, todayISO, toISODate } from '@/lib/dates'
import { buildIcs, downloadIcs, eventRrule, type IcsItem } from '@/lib/ics'
import { cn } from '@/lib/utils'
import { isOpen, useChores, useEvents } from '@/features/chores/api'
import { useBills, useRentPeriods } from '@/features/finance/api'
import { monthLabel } from '@/features/rent/RentPage'
import { isIssueOpen, useIssues } from '@/features/house/api'
import { EventForm } from './EventForm'
import { KIND_META, useCalendarItems, type CalItem, type CalKind } from './items'

const KINDS: CalKind[] = ['event', 'chore', 'turn', 'repair', 'bill', 'rent']

function ItemRow({ item }: { item: CalItem }) {
  const body = (
    <>
      <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color, opacity: item.kind === 'turn' ? 0.55 : 1 }} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-sm font-medium', item.done && 'text-muted-foreground line-through decoration-muted-foreground/50', item.kind === 'turn' && 'italic')}>{item.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{[item.time, item.subtitle].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{KIND_META[item.kind].label.replace(/s$/, '').replace('Planned turn', 'Turn')}</span>
      {item.done && <Check className="size-3.5 shrink-0 text-success" aria-label="Done" />}
    </>
  )
  return item.to ? <Link to={item.to} className="flex items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-muted/50">{body}</Link> : <div className="flex items-start gap-2.5 px-2 py-2">{body}</div>
}

/** Export upcoming items so phone calendars can remind people even when the app is closed. */
function useExport() {
  const events = useEvents()
  const chores = useChores()
  const bills = useBills()
  const rent = useRentPeriods()
  const issues = useIssues()
  const { me, settings, household, memberName } = useHousehold()
  return () => {
    const today = todayISO()
    const horizon = addDaysISO(today, 120)
    const choreRemind = settings?.chore_reminder_days ?? 1
    const billRemind = settings?.reminder_days_before ?? 3
    const items: IcsItem[] = []
    for (const e of events.data ?? []) {
      const ended = e.recurrence === 'none' ? e.end_at.slice(0, 10) < today : e.recurrence_until !== null && e.recurrence_until < today
      if (ended) continue
      items.push({
        uid: `event-${e.id}`, title: e.title, description: e.description, location: e.location, allDay: e.all_day,
        start: e.all_day ? toISODate(new Date(e.start_at)) : e.start_at, end: e.all_day ? toISODate(new Date(e.end_at)) : e.end_at,
        rrule: eventRrule(e.recurrence, e.recurrence_interval, e.recurrence_until), alarmMinutesBefore: e.remind_minutes_before,
      })
    }
    for (const c of chores.data ?? []) {
      if (!isOpen(c) || !c.due_date || c.assigned_member_id !== me?.id || c.due_date > horizon) continue
      const days = c.remind_days_before ?? choreRemind
      // Whole-week turns become one multi-day entry, with an alarm on the first morning.
      items.push({ uid: `chore-${c.id}`, title: `Chore: ${c.title}`, description: c.description, allDay: true, start: c.starts_on ?? c.due_date, end: c.due_date, alarmMinutesBefore: c.starts_on ? -540 : days * 1440 - 540 })
    }
    for (const b of bills.data ?? []) {
      if (b.status !== 'unpaid' || !b.due_date || b.due_date < today || b.due_date > horizon) continue
      items.push({ uid: `bill-${b.id}`, title: `Bill due: ${b.title}`, allDay: true, start: b.due_date, alarmMinutesBefore: billRemind * 1440 - 540 })
    }
    for (const p of rent.data ?? []) {
      if (p.status === 'void' || p.status === 'settled' || p.due_date < today || p.due_date > horizon) continue
      items.push({ uid: `rent-${p.id}`, title: `Rent due · ${monthLabel(p.period_month)}`, description: `${memberName(p.collector_member_id)} pays the landlord`, allDay: true, start: p.due_date, alarmMinutesBefore: billRemind * 1440 - 540 })
    }
    for (const i of issues.data ?? []) {
      if (!i.scheduled_for || !isIssueOpen(i) || i.scheduled_for.slice(0, 10) < today) continue
      const end = new Date(new Date(i.scheduled_for).getTime() + 60 * 60_000).toISOString()
      items.push({ uid: `repair-${i.id}`, title: `Repair visit: ${i.title}`, description: [i.contractor_name, i.contractor_phone].filter(Boolean).join(' · ') || null, location: i.location, allDay: false, start: i.scheduled_for, end, alarmMinutesBefore: 120 })
    }
    if (!items.length) return toast.info('Nothing upcoming to export yet.')
    downloadIcs(`${(household?.name ?? 'homebase').replace(/[^\w-]+/g, '-').toLowerCase()}-calendar.ics`, buildIcs(items, household?.name ?? 'HomeBase'))
    toast.success(`Exported ${items.length} item${items.length === 1 ? '' : 's'}. Open the file to add them to your calendar.`)
  }
}

export default function CalendarPage() {
  const { settings, me, memberName } = useHousehold()
  const online = useOnline()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = todayISO()
  const month = /^\d{4}-\d{2}$/.test(params.get('m') ?? '') ? `${params.get('m')}-01` : startOfMonthISO()
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(params.get('d') ?? '') ? params.get('d')! : month === startOfMonthISO() ? today : month
  const view = params.get('view') === 'agenda' ? 'agenda' : 'month'
  const [kinds, setKinds] = useState<Set<CalKind>>(() => new Set(KINDS))
  const [mineOnly, setMineOnly] = useState(false)
  const [newEvent, setNewEvent] = useState(false)
  const doExport = useExport()

  useEffect(() => {
    if (params.get('new') !== '1') return
    setNewEvent(true)
    const p = new URLSearchParams(params)
    p.delete('new')
    setParams(p, { replace: true })
  }, [params, setParams])

  const weekStart = settings?.week_starts_on ?? 1
  const grid = useMemo(() => {
    const first = parseDate(month)!
    const offset = (first.getDay() - weekStart + 7) % 7
    const start = addDaysISO(month, -offset)
    return Array.from({ length: 42 }, (_, i) => addDaysISO(start, i))
  }, [month, weekStart])

  const rangeStart = view === 'agenda' ? today : grid[0]
  const rangeEnd = view === 'agenda' ? addDaysISO(today, 60) : grid[41]
  const cal = useCalendarItems(rangeStart, rangeEnd)
  const visible = useMemo(
    // The Upcoming list shows a whole-week turn once instead of repeating it every day.
    () => cal.items.filter((i) => !(view === 'agenda' && i.continues) && kinds.has(i.kind) && (!mineOnly || i.kind === 'event' || i.kind === 'bill' || i.kind === 'rent' || i.kind === 'repair' || i.memberId === me?.id || (i.kind === 'chore' && !i.memberId))),
    [cal.items, view, kinds, mineOnly, me?.id],
  )
  const byDay = useMemo(() => {
    const m = new Map<string, CalItem[]>()
    for (const i of visible) m.set(i.date, [...(m.get(i.date) ?? []), i])
    return m
  }, [visible])

  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k)
      else p.set(k, v)
    }
    setParams(p, { replace: true })
  }
  const goMonth = (delta: number) => set({ m: format(addMonths(parseDate(month)!, delta), 'yyyy-MM'), d: null })
  const toggleKind = (k: CalKind) => setKinds((s) => {
    const n = new Set(s)
    if (n.has(k)) n.delete(k)
    else n.add(k)
    return n
  })
  const dayItems = byDay.get(selected) ?? []
  const weekdays = Array.from({ length: 7 }, (_, i) => format(new Date(2024, 0, 7 + ((i + weekStart) % 7)), 'EEE'))

  return (
    <>
      <PageHeader
        title="Calendar"
        description="Bills, rent, chores, repairs and house events in one place."
        actions={
          <>
            <Button variant="outline" onClick={doExport} title="Download an .ics file for Apple, Google or Outlook Calendar"><Download /> Add to my calendar</Button>
            <Button onClick={() => setNewEvent(true)} disabled={!online}><Plus /> New event</Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {view === 'month' && (
          <div className="flex items-center gap-1">
            <Button size="icon" variant="outline" className="size-8" onClick={() => goMonth(-1)} aria-label="Previous month"><ChevronLeft /></Button>
            <h2 className="w-36 text-center text-sm font-semibold">{format(parseDate(month)!, 'MMMM yyyy')}</h2>
            <Button size="icon" variant="outline" className="size-8" onClick={() => goMonth(1)} aria-label="Next month"><ChevronRight /></Button>
            <Button size="sm" variant="ghost" onClick={() => set({ m: null, d: null })}>Today</Button>
          </div>
        )}
        <div className="inline-flex rounded-lg border bg-card p-0.5 text-sm" role="group" aria-label="View">
          {(['month', 'agenda'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => set({ view: v === 'month' ? null : v })} className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium text-muted-foreground', view === v && 'bg-muted text-foreground')}>
              {v === 'month' ? <CalendarDays className="size-3.5" /> : <List className="size-3.5" />} {v === 'month' ? 'Month' : 'Upcoming'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5 sm:ml-auto">
          {KINDS.map((k) => (
            <button key={k} type="button" aria-pressed={kinds.has(k)} onClick={() => toggleKind(k)} className={cn('flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium', kinds.has(k) ? 'bg-card' : 'text-muted-foreground opacity-60')}>
              <span className="size-2 rounded-full" style={{ backgroundColor: KIND_META[k].color }} /> {KIND_META[k].label}
            </button>
          ))}
          <button type="button" aria-pressed={mineOnly} onClick={() => setMineOnly((v) => !v)} className={cn('rounded-full border px-2.5 py-1 text-xs font-medium', mineOnly ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground')}>
            Only my chores
          </button>
        </div>
      </div>

      {cal.error ? (
        <ErrorState error={cal.error} onRetry={() => void cal.refetch()} />
      ) : view === 'agenda' ? (
        cal.isLoading ? (
          <LoadingState rows={6} />
        ) : visible.length === 0 ? (
          <EmptyState icon={CalendarDays} title="Nothing in the next 60 days" description="Add a house event, or set up rotations, bills and rent to fill the calendar." />
        ) : (
          <div className="space-y-4">
            {[...byDay.entries()].map(([day, items]) => (
              <section key={day}>
                <h3 className={cn('mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground', day === today && 'text-primary')}>{day === today ? 'Today · ' : day === addDaysISO(today, 1) ? 'Tomorrow · ' : ''}{formatDate(day, 'EEEE d MMMM')}</h3>
                <Card className="gap-0 p-1">{items.map((i) => <ItemRow key={i.key} item={i} />)}</Card>
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <Card className="gap-0 overflow-hidden p-0">
            <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {weekdays.map((d) => <div key={d} className="py-2">{d}</div>)}
            </div>
            <div className="grid grid-cols-7" role="grid" aria-label={format(parseDate(month)!, 'MMMM yyyy')}>
              {grid.map((day) => {
                const items = byDay.get(day) ?? []
                const inMonth = day.slice(0, 7) === month.slice(0, 7)
                return (
                  <button
                    key={day}
                    type="button"
                    role="gridcell"
                    aria-selected={day === selected}
                    aria-label={`${formatDate(day, 'EEEE d MMMM')}: ${items.length} item${items.length === 1 ? '' : 's'}`}
                    onClick={() => set({ d: day, m: day.slice(0, 7) === month.slice(0, 7) ? params.get('m') : day.slice(0, 7) })}
                    onDoubleClick={() => { if (!online) return; set({ d: day }); setNewEvent(true) }}
                    className={cn('flex min-h-16 flex-col items-stretch gap-0.5 border-b border-r p-1 text-left transition-colors hover:bg-muted/40 sm:min-h-24 [&:nth-child(7n)]:border-r-0', !inMonth && 'bg-muted/20 text-muted-foreground/60', day === selected && 'bg-primary/8 ring-1 ring-inset ring-primary/40')}
                  >
                    <span className={cn('flex size-6 items-center justify-center self-end rounded-full text-xs tabular sm:self-start', day === today && 'bg-primary font-semibold text-primary-foreground')}>{Number(day.slice(8))}</span>
                    <span className="hidden flex-col gap-0.5 sm:flex">
                      {items.slice(0, 3).map((i) => (
                        <span key={i.key} className={cn('flex items-center gap-1 truncate rounded px-1 text-[11px] leading-5', i.done && 'line-through opacity-60', i.kind === 'turn' && 'italic opacity-75')} style={{ backgroundColor: `color-mix(in oklch, ${i.color} 14%, transparent)` }}>
                          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: i.color }} />
                          <span className="min-w-0">
                            <span className="block truncate">{i.title}</span>
                            {(i.kind === 'chore' || i.kind === 'turn') && <span className="block truncate text-[10px] leading-4 text-muted-foreground">{i.memberId ? memberName(i.memberId) : 'Anyone'}</span>}
                          </span>
                        </span>
                      ))}
                      {items.length > 3 && <span className="px-1 text-[11px] text-muted-foreground">+{items.length - 3} more</span>}
                    </span>
                    <span className="flex flex-wrap justify-center gap-0.5 sm:hidden">
                      {items.slice(0, 4).map((i) => <span key={i.key} className="size-1.5 rounded-full" style={{ backgroundColor: i.color }} />)}
                    </span>
                  </button>
                )
              })}
            </div>
          </Card>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{selected === today ? 'Today' : formatDate(selected, 'EEEE d MMMM')}</h3>
              <Button size="sm" variant="ghost" onClick={() => setNewEvent(true)} disabled={!online}><CalendarPlus /> Add</Button>
            </div>
            <Card className="gap-0 p-1">
              {cal.isLoading ? <LoadingState rows={3} /> : dayItems.length === 0 ? <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing on this day.</p> : dayItems.map((i) => <ItemRow key={i.key} item={i} />)}
            </Card>
            <p className="text-xs text-muted-foreground">Planned turns are previews of future rotation turns. They become real chores a few days before they’re due.</p>
          </div>
        </div>
      )}
      <EventForm open={newEvent} onOpenChange={setNewEvent} defaultDate={view === 'month' ? selected : today} onSaved={(id) => navigate(`/calendar/events/${id}`)} />
    </>
  )
}
