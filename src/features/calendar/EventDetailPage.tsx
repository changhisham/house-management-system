import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { format } from 'date-fns'
import { CalendarPlus, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { CommentThread } from '@/components/common/Comments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { KeyValue } from '@/components/common/display'
import { ErrorState, PageLoading } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime, toISODate } from '@/lib/dates'
import { buildIcs, downloadIcs, eventRrule } from '@/lib/ics'
import { expandOccurrences } from '@/lib/recurrence'
import type { HouseEvent } from '@/lib/types'
import { useEvent, useHouseRpc } from '@/features/chores/api'
import { EventForm, reminderLabel } from './EventForm'
import { EVENT_CATEGORIES, eventTime } from './items'

export function describeRepeat(e: HouseEvent) {
  if (e.recurrence === 'none') return 'Doesn’t repeat'
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[e.recurrence]
  const every = e.recurrence_interval === 1 ? `Every ${unit}` : `Every ${e.recurrence_interval} ${unit}s`
  return e.recurrence_until ? `${every} until ${format(new Date(`${e.recurrence_until}T00:00:00`), 'd MMM yyyy')}` : every
}

export default function EventDetailPage() {
  const { id = '' } = useParams()
  const event = useEvent(id)
  const navigate = useNavigate()
  const online = useOnline()
  const { me, isOwner, memberName, household } = useHousehold()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const remove = useHouseRpc('delete_event', 'Event deleted', () => navigate('/calendar', { replace: true }))

  if (event.isLoading) return <PageLoading />
  if (event.error || !event.data) return <ErrorState error={event.error ?? 'Event not found'} onRetry={() => event.refetch()} />
  const e = event.data
  const meta = EVENT_CATEGORIES[e.category] ?? EVENT_CATEGORIES.other
  const Icon = meta.icon
  const start = new Date(e.start_at)
  const end = new Date(e.end_at)
  const upcoming = e.recurrence === 'none' ? [] : expandOccurrences([e], new Date(), new Date(Date.now() + 400 * 86_400_000), 5000).slice(0, 5)
  const when = e.all_day
    ? toISODate(start) === toISODate(end) ? format(start, 'EEEE d MMMM yyyy') : `${format(start, 'EEE d MMM')} – ${format(end, 'EEE d MMM yyyy')}`
    : toISODate(start) === toISODate(end) ? `${format(start, 'EEEE d MMMM yyyy')}, ${eventTime(e, start, end)}` : `${format(start, 'EEE d MMM, h:mm a')} – ${format(end, 'EEE d MMM, h:mm a')}`

  const addToCalendar = () =>
    downloadIcs(`${e.title.replace(/[^\w-]+/g, '-').toLowerCase()}.ics`, buildIcs([{
      uid: `event-${e.id}`, title: e.title, description: e.description, location: e.location, allDay: e.all_day,
      start: e.all_day ? toISODate(start) : e.start_at, end: e.all_day ? toISODate(end) : e.end_at,
      rrule: eventRrule(e.recurrence, e.recurrence_interval, e.recurrence_until), alarmMinutesBefore: e.remind_minutes_before,
    }], household?.name))

  return (
    <>
      <PageHeader
        back={{ to: '/calendar', label: 'Calendar' }}
        title={e.title}
        description={meta.label}
        actions={
          <>
            <Button variant="outline" onClick={addToCalendar}><CalendarPlus /> Add to my calendar</Button>
            <Button variant="outline" onClick={() => setEditing(true)} disabled={!online}><Pencil /> Edit</Button>
            {(isOwner || e.created_by_member_id === me?.id) && <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete</Button>}
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card className="gap-5 p-5">
            <div className="flex items-center gap-3">
              <span className="flex size-11 items-center justify-center rounded-xl" style={{ backgroundColor: `color-mix(in oklch, ${meta.color} 16%, transparent)`, color: meta.color }}><Icon className="size-5" /></span>
              <div>
                <p className="font-semibold">{when}</p>
                {e.location && <p className="text-sm text-muted-foreground">{e.location}</p>}
              </div>
            </div>
            {e.description && <p className="whitespace-pre-wrap text-sm">{e.description}</p>}
            <KeyValue items={[['Repeats', describeRepeat(e)], ['Reminder', reminderLabel(e.remind_minutes_before)], ['Added by', memberName(e.created_by_member_id)], ['Added', formatDateTime(e.created_at)]]} />
          </Card>
          <Card className="p-5">
            <CommentThread targetType="house_event" targetId={e.id} />
          </Card>
        </div>
        {upcoming.length > 0 && (
          <Card className="h-fit gap-2 p-4">
            <h3 className="text-sm font-semibold">Next dates</h3>
            <ul className="space-y-1.5 text-sm">
              {upcoming.map((o) => (
                <li key={o.key} className="flex justify-between rounded-md bg-muted/50 px-2.5 py-1.5">
                  <span>{format(o.start, 'EEE d MMM yyyy')}</span>
                  <span className="text-muted-foreground">{e.all_day ? 'All day' : format(o.start, 'h:mm a')}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <EventForm open={editing} onOpenChange={setEditing} event={e} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete “${e.title}”?`} description={e.recurrence !== 'none' ? 'This removes every repeat of the event, and its comments.' : 'This removes the event and its comments.'} confirmLabel="Delete event" destructive onConfirm={() => remove.mutateAsync({ p_event: e.id })} />
    </>
  )
}
