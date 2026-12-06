import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { format } from 'date-fns'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { todayISO, toISODate } from '@/lib/dates'
import type { HouseEvent } from '@/lib/types'
import { Field, OptionSelect } from '@/features/finance/forms'
import { useHouseRpc } from '@/features/chores/api'
import { EVENT_CATEGORY_OPTIONS } from './items'

const REPEAT = [
  { value: 'none', label: 'Doesn’t repeat' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
]

export const EVENT_REMINDERS = [
  { value: 'none', label: 'No reminder' },
  { value: '0', label: 'At the start' },
  { value: '15', label: '15 minutes before' },
  { value: '60', label: '1 hour before' },
  { value: '180', label: '3 hours before' },
  { value: '1440', label: '1 day before' },
  { value: '2880', label: '2 days before' },
  { value: '10080', label: '1 week before' },
]
export const reminderLabel = (m: number | null) => EVENT_REMINDERS.find((r) => r.value === String(m))?.label ?? (m === null ? 'No reminder' : `${m} minutes before`)

const schema = z
  .object({
    title: z.string().trim().min(1, 'Give it a title').max(120),
    category: z.string().min(1),
    all_day: z.boolean(),
    start_date: z.string().min(1, 'Required'),
    start_time: z.string(),
    end_date: z.string().min(1, 'Required'),
    end_time: z.string(),
    location: z.string().trim().max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    recurrence: z.string(),
    interval: z.string().regex(/^(?:[1-9]|1[0-2])$/, '1 to 12'),
    until: z.string().optional(),
    remind: z.string(),
  })
  .superRefine((v, ctx) => {
    if (!v.all_day && (!v.start_time || !v.end_time)) ctx.addIssue({ code: 'custom', path: ['end_time'], message: 'Choose start and end times' })
    const s = v.all_day ? v.start_date : `${v.start_date}T${v.start_time}`
    const e = v.all_day ? v.end_date : `${v.end_date}T${v.end_time}`
    if (e < s) ctx.addIssue({ code: 'custom', path: ['end_date'], message: 'Ends before it starts' })
    if (v.recurrence !== 'none' && v.until && v.until < v.start_date) ctx.addIssue({ code: 'custom', path: ['until'], message: 'Must be after the first event' })
  })
type In = z.input<typeof schema>

/** Local date + time → ISO instant. All-day events span local midnight to 23:59. */
function toInstant(date: string, time: string, allDay: boolean, end: boolean) {
  return new Date(`${date}T${allDay ? (end ? '23:59:00' : '00:00:00') : `${time}:00`}`).toISOString()
}

export function EventForm({ open, onOpenChange, event, defaultDate, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; event?: HouseEvent; defaultDate?: string; onSaved?: (id: string) => void }) {
  const { householdId } = useHousehold()
  const create = useHouseRpc<Record<string, unknown>, string>('create_event', 'Event added to the calendar')
  const update = useHouseRpc<Record<string, unknown>>('update_event', 'Event updated')
  // Starting values matter: the form renders (hidden) before it's first opened.
  const form = useForm<In, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { title: '', category: 'gathering', all_day: false, start_date: '', start_time: '19:00', end_date: '', end_time: '21:00', location: '', description: '', recurrence: 'none', interval: '1', until: '', remind: '60' },
  })

  useEffect(() => {
    if (!open) return
    if (event) {
      const s = new Date(event.start_at)
      const e = new Date(event.end_at)
      form.reset({ title: event.title, category: event.category, all_day: event.all_day, start_date: toISODate(s), start_time: format(s, 'HH:mm'), end_date: toISODate(e), end_time: format(e, 'HH:mm'), location: event.location ?? '', description: event.description ?? '', recurrence: event.recurrence, interval: String(event.recurrence_interval), until: event.recurrence_until ?? '', remind: event.remind_minutes_before === null ? 'none' : String(event.remind_minutes_before) })
    } else {
      const d = defaultDate ?? todayISO()
      form.reset({ title: '', category: 'gathering', all_day: false, start_date: d, start_time: '19:00', end_date: d, end_time: '21:00', location: '', description: '', recurrence: 'none', interval: '1', until: '', remind: '60' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const allDay = form.watch('all_day')
  const recurrence = form.watch('recurrence')
  const startDate = form.watch('start_date')

  const submit = form.handleSubmit(async (v) => {
    const payload = {
      p_title: v.title, p_category: v.category, p_all_day: v.all_day,
      p_start_at: toInstant(v.start_date, v.start_time, v.all_day, false), p_end_at: toInstant(v.end_date, v.end_time, v.all_day, true),
      p_location: v.location || null, p_description: v.description || null, p_recurrence: v.recurrence,
      p_recurrence_interval: Number(v.interval), p_recurrence_until: v.recurrence !== 'none' && v.until ? v.until : null,
      p_remind_minutes_before: v.remind === 'none' ? null : Number(v.remind),
    }
    try {
      if (event) {
        await update.mutateAsync({ p_event: event.id, ...payload })
        onSaved?.(event.id)
      } else {
        onSaved?.(await create.mutateAsync({ p_household: householdId, ...payload }))
      }
      onOpenChange(false)
    } catch {
      /* toast shown */
    }
  })

  const e = form.formState.errors
  const busy = form.formState.isSubmitting
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{event ? 'Edit event' : 'New house event'}</DialogTitle>
          <DialogDescription>Landlord visits, guests staying over, technicians, house dinners: anything the others should know about.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="What’s happening?" error={e.title?.message} htmlFor="ev-title">
            <Input id="ev-title" placeholder="e.g. Aircon servicing" autoFocus {...form.register('title')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type">
              <Controller control={form.control} name="category" render={({ field }) => <OptionSelect options={EVENT_CATEGORY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <label htmlFor="ev-allday" className="flex cursor-pointer items-center justify-between gap-3 self-end rounded-lg border px-3 py-2">
              <span className="text-sm font-medium">All day</span>
              <Controller control={form.control} name="all_day" render={({ field }) => <Switch id="ev-allday" checked={field.value} onCheckedChange={field.onChange} />} />
            </label>
            <Field label="Starts" error={e.start_date?.message}>
              <div className="flex gap-2">
                <Input type="date" aria-label="Start date" {...form.register('start_date', { onChange: (ev) => { const end = form.getValues('end_date'); if (!end || end < ev.target.value) form.setValue('end_date', ev.target.value) } })} />
                {!allDay && <Input type="time" aria-label="Start time" className="w-32" {...form.register('start_time')} />}
              </div>
            </Field>
            <Field label="Ends" error={e.end_date?.message ?? e.end_time?.message}>
              <div className="flex gap-2">
                <Input type="date" aria-label="End date" min={startDate} {...form.register('end_date')} />
                {!allDay && <Input type="time" aria-label="End time" className="w-32" {...form.register('end_time')} />}
              </div>
            </Field>
            <Field label="Repeats">
              <Controller control={form.control} name="recurrence" render={({ field }) => <OptionSelect options={REPEAT} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Reminder">
              <Controller control={form.control} name="remind" render={({ field }) => <OptionSelect options={EVENT_REMINDERS} value={field.value} onChange={field.onChange} />} />
            </Field>
            {recurrence && recurrence !== 'none' && (
              <>
                <Field label="Every" error={e.interval?.message} hint={`${recurrence === 'daily' ? 'day' : (recurrence ?? '').replace('ly', '')}(s)`}>
                  <Input inputMode="numeric" className="tabular" {...form.register('interval')} />
                </Field>
                <Field label="Until (optional)" error={e.until?.message}>
                  <Input type="date" min={startDate} {...form.register('until')} />
                </Field>
              </>
            )}
          </div>
          <Field label="Where (optional)" htmlFor="ev-loc">
            <Input id="ev-loc" placeholder="e.g. Living room" {...form.register('location')} />
          </Field>
          <Field label="Details (optional)">
            <Textarea rows={2} {...form.register('description')} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {event ? 'Save' : 'Add event'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
