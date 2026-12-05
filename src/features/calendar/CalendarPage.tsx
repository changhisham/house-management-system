import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, startOfDay, startOfMonth, startOfWeek } from 'date-fns'
import { Bell, ChevronLeft, ChevronRight, MapPin, Plus, Repeat, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { FormDialog, type FieldDef } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { toISODate } from '@/lib/dates'
import { EVENT_TYPES, options, titleCase } from '@/lib/format'
import { expandOccurrences } from '@/lib/recurrence'
import { supabase, unwrap } from '@/lib/supabase'
import type { HouseEvent } from '@/lib/types'
import { cn } from '@/lib/utils'
import { zOptDate, zOptText, zText } from '@/lib/validation'

type View = 'month' | 'week' | 'day' | 'agenda'
interface CalItem {
  key: string
  title: string
  start: Date
  end: Date
  allDay: boolean
  kind: 'event' | 'bill' | 'task' | 'maintenance'
  color: string
  event?: HouseEvent
  link?: string
  meta?: string
}

const KIND_COLOR = { event: 'var(--primary)', bill: '#d97706', task: '#6366f1', maintenance: '#db2777' }
const REMINDERS = [{ value: '0', label: 'No reminder' }, { value: '30', label: '30 minutes before' }, { value: '60', label: '1 hour before' }, { value: '1440', label: '1 day before' }, { value: '4320', label: '3 days before' }, { value: '10080', label: '1 week before' }]

const eventSchema = z
  .object({
    title: zText('Title', 160),
    event_type: z.enum(EVENT_TYPES),
    all_day: z.boolean(),
    start_at: z.string().min(1, 'Start is required'),
    end_at: z.string().min(1, 'End is required'),
    location: zOptText(160),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly']),
    recurrence_interval: z.string().refine((v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 365, 'Every 1–365').transform(Number),
    recurrence_until: zOptDate(),
    reminder: z.string(),
    description: zOptText(),
  })
  .refine((v) => new Date(v.end_at) >= new Date(v.start_at), { message: 'End must be after start', path: ['end_at'] })

function toLocalInput(d: Date) {
  return `${toISODate(d)}T${format(d, 'HH:mm')}`
}

export default function CalendarPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [view, setView] = useState<View>(() => (window.innerWidth < 768 ? 'agenda' : 'month'))
  const [cursor, setCursor] = useState(new Date())
  const [editing, setEditing] = useState<HouseEvent | 'new' | null>(null)
  const [newStart, setNewStart] = useState<Date>(new Date())
  const [deleting, setDeleting] = useState<HouseEvent | null>(null)
  const canManage = can('calendar.manage', propertyId)

  const range = useMemo(() => {
    if (view === 'month') return { start: startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }), end: endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }) }
    if (view === 'week') return { start: startOfWeek(cursor, { weekStartsOn: 1 }), end: endOfWeek(cursor, { weekStartsOn: 1 }) }
    if (view === 'day') return { start: startOfDay(cursor), end: addDays(startOfDay(cursor), 1) }
    return { start: startOfDay(cursor), end: addDays(startOfDay(cursor), 60) }
  }, [view, cursor])
  const fromISO = toISODate(range.start)
  const toISO = toISODate(range.end)

  const events = useRows<HouseEvent>(['events', propertyId], () => supabase.from('house_events').select('*, event_reminders(id, minutes_before)').eq('property_id', propertyId))
  const bills = useRows<{ id: string; title: string; due_date: string; provider_payment_status: string }>(['bills', propertyId, 'calendar', fromISO, toISO], () =>
    supabase.from('bills').select('id,title,due_date,provider_payment_status').eq('property_id', propertyId).neq('status', 'void').gte('due_date', fromISO).lte('due_date', toISO), can('bills.view', propertyId))
  const tasks = useRows<{ id: string; title: string; due_date: string; status: string }>(['tasks', propertyId, 'calendar', fromISO, toISO], () =>
    supabase.from('tasks').select('id,title,due_date,status').eq('property_id', propertyId).not('status', 'in', '(done,cancelled)').gte('due_date', fromISO).lte('due_date', toISO), can('tasks.view', propertyId))
  const repairs = useRows<{ id: string; title: string; scheduled_date: string }>(['maintenance', propertyId, 'calendar', fromISO, toISO], () =>
    supabase.from('maintenance_requests').select('id,title,scheduled_date').eq('property_id', propertyId).not('status', 'in', '(completed,cancelled)').gte('scheduled_date', fromISO).lte('scheduled_date', toISO), can('maintenance.view', propertyId))

  const items: CalItem[] = useMemo(() => {
    const day = (iso: string) => new Date(`${iso}T00:00:00`)
    const out: CalItem[] = expandOccurrences(events.data ?? [], range.start, range.end).map((o) => ({
      key: o.key, title: o.source.title, start: o.start, end: o.end, allDay: o.source.all_day, kind: 'event', color: o.source.color ?? KIND_COLOR.event, event: o.source,
      meta: [titleCase(o.source.event_type), o.source.location].filter(Boolean).join(' · '),
    }))
    for (const b of bills.data ?? []) out.push({ key: `b-${b.id}`, title: `Bill due: ${b.title}`, start: day(b.due_date), end: day(b.due_date), allDay: true, kind: 'bill', color: KIND_COLOR.bill, link: `/bills/${b.id}`, meta: b.provider_payment_status === 'paid' ? 'Paid' : 'Unpaid' })
    for (const t of tasks.data ?? []) out.push({ key: `t-${t.id}`, title: t.title, start: day(t.due_date), end: day(t.due_date), allDay: true, kind: 'task', color: KIND_COLOR.task, link: '/tasks', meta: titleCase(t.status) })
    for (const m of repairs.data ?? []) out.push({ key: `m-${m.id}`, title: `Repair: ${m.title}`, start: day(m.scheduled_date), end: day(m.scheduled_date), allDay: true, kind: 'maintenance', color: KIND_COLOR.maintenance, link: `/maintenance/${m.id}` })
    return out.sort((a, b) => a.start.getTime() - b.start.getTime())
  }, [events.data, bills.data, tasks.data, repairs.data, range])

  const itemsOn = (d: Date) => items.filter((i) => isSameDay(i.start, d) || (i.start < d && i.end > d))

  const save = useMut(async (v: z.infer<typeof eventSchema>) => {
    const { reminder, ...fields } = v
    const row = {
      ...fields,
      start_at: new Date(v.all_day ? `${v.start_at.slice(0, 10)}T00:00` : v.start_at).toISOString(),
      end_at: new Date(v.all_day ? `${v.end_at.slice(0, 10)}T23:59` : v.end_at).toISOString(),
    }
    const saved = editing && editing !== 'new'
      ? unwrap<HouseEvent>(await supabase.from('house_events').update(row).eq('id', editing.id).select().single())
      : unwrap<HouseEvent>(await supabase.from('house_events').insert({ ...row, property_id: propertyId }).select().single())
    await supabase.from('event_reminders').delete().eq('event_id', saved.id)
    if (reminder !== '0') unwrap(await supabase.from('event_reminders').insert({ event_id: saved.id, minutes_before: Number(reminder) }).select())
  }, { invalidate: [['events']], success: 'Event saved' })
  const remove = useMut(async (e: HouseEvent) => { const { error } = await supabase.from('house_events').delete().eq('id', e.id); if (error) throw error }, { invalidate: [['events']], success: 'Event deleted' })

  const fields: FieldDef[] = [
    { name: 'title', label: 'Title', span: 2 },
    { name: 'event_type', label: 'Type', type: 'select', options: options(EVENT_TYPES) },
    { name: 'location', label: 'Location' },
    { name: 'start_at', label: 'Starts', type: 'datetime' },
    { name: 'end_at', label: 'Ends', type: 'datetime' },
    { name: 'all_day', label: 'All day', type: 'switch', span: 2 },
    { name: 'recurrence', label: 'Repeats', type: 'select', options: options(['none', 'daily', 'weekly', 'monthly', 'yearly'] as const) },
    { name: 'recurrence_interval', label: 'Every (interval)', type: 'number' },
    { name: 'recurrence_until', label: 'Repeat until', type: 'date' },
    { name: 'reminder', label: 'Reminder', type: 'select', options: REMINDERS },
    { name: 'description', label: 'Description', type: 'textarea' },
  ]

  const step = (dir: 1 | -1) => setCursor((c) => (view === 'month' ? addMonths(c, dir) : view === 'week' ? addWeeks(c, dir) : addDays(c, view === 'agenda' ? dir * 30 : dir)))
  const title = view === 'month' ? format(cursor, 'MMMM yyyy') : view === 'week' ? `${format(range.start, 'd MMM')} – ${format(range.end, 'd MMM yyyy')}` : view === 'day' ? format(cursor, 'EEEE, d MMMM yyyy') : `From ${format(cursor, 'd MMM yyyy')}`
  const openItem = (i: CalItem) => (i.event ? canManage && setEditing(i.event) : i.link && navigate(i.link))
  const openNew = (d: Date) => { if (!canManage) return; const s = new Date(d); if (s.getHours() === 0) s.setHours(9); setNewStart(s); setEditing('new') }
  const loading = events.isLoading

  const editingDefaults = editing && editing !== 'new'
    ? { ...editing, start_at: toLocalInput(new Date(editing.start_at)), end_at: toLocalInput(new Date(editing.end_at)), recurrence_interval: String(editing.recurrence_interval), reminder: String(editing.event_reminders?.[0]?.minutes_before ?? 0) }
    : { title: '', event_type: 'general', all_day: false, start_at: toLocalInput(newStart), end_at: toLocalInput(new Date(newStart.getTime() + 3600_000)), recurrence: 'none', recurrence_interval: '1', reminder: '1440', location: '', description: '' }

  return (
    <div className="space-y-4">
      <PageHeader title="Calendar" description="House events with bill due dates, tasks and maintenance visits."
        actions={canManage && <Button size="sm" onClick={() => openNew(new Date())}><Plus /> New event</Button>} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="outline" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft /></Button>
          <Button size="sm" variant="outline" onClick={() => setCursor(new Date())}>Today</Button>
          <Button size="icon-sm" variant="outline" onClick={() => step(1)} aria-label="Next"><ChevronRight /></Button>
          <h2 className="ml-2 text-sm font-semibold sm:text-base">{title}</h2>
        </div>
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList><TabsTrigger value="month">Month</TabsTrigger><TabsTrigger value="week">Week</TabsTrigger><TabsTrigger value="day">Day</TabsTrigger><TabsTrigger value="agenda">Agenda</TabsTrigger></TabsList>
        </Tabs>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        {(['event', 'bill', 'task', 'maintenance'] as const).map((k) => <span key={k} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: KIND_COLOR[k] }} />{titleCase(k)}</span>)}
      </div>

      {events.error ? <ErrorState error={events.error} onRetry={() => events.refetch()} /> : loading ? <LoadingState rows={6} /> : view === 'month' ? (
        <Card className="gap-0 overflow-hidden p-0">
          <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-2">{d}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {Array.from({ length: Math.round((range.end.getTime() - range.start.getTime()) / 86_400_000) }).map((_, i) => {
              const d = addDays(range.start, i)
              const dayItems = itemsOn(d)
              const today = isSameDay(d, new Date())
              return (
                <div key={i} className={cn('min-h-20 border-b border-r p-1 sm:min-h-28', !isSameMonth(d, cursor) && 'bg-muted/20 text-muted-foreground')}
                  onDoubleClick={() => openNew(d)}>
                  <button type="button" onClick={() => { setCursor(d); setView('day') }}
                    className={cn('mb-1 flex size-6 items-center justify-center rounded-full text-xs', today && 'bg-primary font-semibold text-primary-foreground')}>{format(d, 'd')}</button>
                  <div className="space-y-0.5">
                    {dayItems.slice(0, 3).map((it) => (
                      <button key={it.key} type="button" onClick={() => openItem(it)} title={it.title}
                        className="flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-left text-[11px] hover:bg-muted">
                        <span className="size-1.5 shrink-0 rounded-full" style={{ background: it.color }} />
                        <span className="truncate">{!it.allDay && <span className="text-muted-foreground">{format(it.start, 'HH:mm')} </span>}{it.title}</span>
                      </button>
                    ))}
                    {dayItems.length > 3 && <button type="button" className="px-1 text-[11px] text-primary" onClick={() => { setCursor(d); setView('day') }}>+{dayItems.length - 3} more</button>}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      ) : view === 'week' ? (
        <div className="grid gap-2 md:grid-cols-7">
          {Array.from({ length: 7 }).map((_, i) => {
            const d = addDays(range.start, i)
            return (
              <Card key={i} className={cn('gap-2 p-3', isSameDay(d, new Date()) && 'border-primary/50')}>
                <button type="button" className="text-left" onClick={() => { setCursor(d); setView('day') }}>
                  <p className="text-xs text-muted-foreground">{format(d, 'EEE')}</p><p className="font-semibold">{format(d, 'd MMM')}</p>
                </button>
                {itemsOn(d).map((it) => <ItemChip key={it.key} item={it} onClick={() => openItem(it)} />)}
                {canManage && <button type="button" onClick={() => openNew(d)} className="text-left text-xs text-muted-foreground hover:text-primary">+ Add</button>}
              </Card>
            )
          })}
        </div>
      ) : (
        <AgendaList items={view === 'day' ? itemsOn(cursor) : items.filter((i) => i.end >= range.start)} onOpen={openItem} grouped={view === 'agenda'} />
      )}

      <FormDialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? 'New event' : 'Edit event'} wide fields={fields} schema={eventSchema}
        defaultValues={editingDefaults} onSubmit={(v) => save.mutateAsync(v)}>
        {editing && editing !== 'new' && <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => { setDeleting(editing); setEditing(null) }}><Trash2 /> Delete event</Button>}
      </FormDialog>
      <ConfirmDialog open={Boolean(deleting)} onOpenChange={(o) => !o && setDeleting(null)} title="Delete event?" description={deleting?.recurrence !== 'none' ? 'This deletes every occurrence of the recurring event.' : undefined}
        destructive confirmLabel="Delete" onConfirm={() => remove.mutateAsync(deleting!)} />
    </div>
  )
}

function ItemChip({ item, onClick }: { item: CalItem; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="w-full rounded-lg border-l-2 bg-muted/40 px-2 py-1.5 text-left text-xs hover:bg-muted" style={{ borderLeftColor: item.color }}>
      <p className="truncate font-medium">{item.title}</p>
      <p className="truncate text-muted-foreground">{item.allDay ? 'All day' : `${format(item.start, 'HH:mm')}–${format(item.end, 'HH:mm')}`}</p>
    </button>
  )
}

function AgendaList({ items, onOpen, grouped }: { items: CalItem[]; onOpen: (i: CalItem) => void; grouped: boolean }) {
  if (!items.length) return <EmptyState title="Nothing scheduled" description="Events, bill due dates, tasks and maintenance visits appear here." />
  const groups = grouped ? Object.entries(items.reduce<Record<string, CalItem[]>>((acc, i) => { const k = toISODate(i.start); (acc[k] ??= []).push(i); return acc }, {})) : [['', items] as [string, CalItem[]]]
  return (
    <div className="space-y-4">
      {groups.map(([day, list]) => (
        <div key={day}>
          {day && <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{format(new Date(`${day}T00:00:00`), 'EEEE, d MMM')}</p>}
          <Card className="gap-0 divide-y p-0">
            {list.map((it) => (
              <button key={it.key} type="button" onClick={() => onOpen(it)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40">
                <span className="h-9 w-1 shrink-0 rounded-full" style={{ background: it.color }} />
                <span className="w-16 shrink-0 text-xs text-muted-foreground tabular">{it.allDay ? 'All day' : format(it.start, 'HH:mm')}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{it.title}</span>
                  {it.meta && <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">{it.event?.location && <MapPin className="size-3" />}{it.meta}</span>}
                </span>
                {it.event && it.event.recurrence !== 'none' && <Repeat className="size-3.5 text-muted-foreground" aria-label="Recurring" />}
                {it.event?.event_reminders?.length ? <Bell className="size-3.5 text-muted-foreground" aria-label="Reminder set" /> : null}
              </button>
            ))}
          </Card>
        </div>
      ))}
    </div>
  )
}
