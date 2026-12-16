import { useEffect, useMemo, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ArrowDown, ArrowUp, Loader2, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { MemberAvatar } from '@/components/common/display'
import { memberDisplayName, useHousehold } from '@/hooks/useHousehold'
import { formatDate, todayISO, toISODate } from '@/lib/dates'
import { describeSchedule, projectTurns, type Frequency } from '@/lib/chores/rotation'
import { cn } from '@/lib/utils'
import type { ChoreRotation } from '@/lib/types'
import { Field, OptionSelect } from '@/features/finance/forms'
import { CHORE_CATEGORY_OPTIONS, PRIORITY_OPTIONS, useHouseRpc } from './api'
import { NONE, reminderOptions, toRemind } from './ChoreForm'

const FREQ_OPTIONS = [
  { value: 'daily', label: 'Day(s)' },
  { value: 'weekly', label: 'Week(s)' },
  { value: 'monthly', label: 'Month(s)' },
]

const schema = z.object({
  title: z.string().trim().min(1, 'Name the chore').max(120),
  description: z.string().trim().max(1000).optional(),
  category: z.string().min(1),
  priority: z.string().min(1),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  interval: z.string().regex(/^(?:[1-9]|1[0-2])$/, '1 to 12'),
  date: z.string().min(1, 'Choose a date'),
  remind: z.string().optional(),
})
type In = z.input<typeof schema>

/** Choose who's in the rotation and in what order. */
function MemberOrder({ order, onChange, nextId, onNext, error }: { order: string[]; onChange: (o: string[]) => void; nextId?: string; onNext?: (id: string) => void; error?: string }) {
  const { members, member } = useHousehold()
  const out = members.filter((m) => !order.includes(m.id))
  const move = (i: number, d: -1 | 1) => {
    const o = [...order]
    ;[o[i], o[i + d]] = [o[i + d], o[i]]
    onChange(o)
  }
  return (
    <div className="space-y-2">
      <ol className="divide-y rounded-lg border">
        {order.map((id, i) => {
          const m = member(id)
          return (
            <li key={id} className={cn('flex items-center gap-2 px-2.5 py-2 text-sm', nextId === id && 'bg-primary/5')}>
              <span className="w-5 text-center text-xs tabular text-muted-foreground">{i + 1}</span>
              <MemberAvatar name={memberDisplayName(m)} color={m?.color} size="sm" />
              <span className="flex-1 truncate">{memberDisplayName(m)}</span>
              {onNext && (
                <Button type="button" size="sm" variant={nextId === id ? 'secondary' : 'ghost'} className="h-7 text-xs" onClick={() => onNext(id)} aria-pressed={nextId === id}>
                  {nextId === id ? 'Goes next' : 'Make next'}
                </Button>
              )}
              <Button type="button" size="icon" variant="ghost" className="size-7" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${memberDisplayName(m)} up`}><ArrowUp /></Button>
              <Button type="button" size="icon" variant="ghost" className="size-7" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${memberDisplayName(m)} down`}><ArrowDown /></Button>
              <Button type="button" size="icon" variant="ghost" className="size-7" disabled={order.length === 1} onClick={() => onChange(order.filter((x) => x !== id))} aria-label={`Remove ${memberDisplayName(m)}`}><Minus /></Button>
            </li>
          )
        })}
      </ol>
      {out.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {out.map((m) => (
            <Button key={m.id} type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => onChange([...order, m.id])}>
              <Plus /> {memberDisplayName(m)}
            </Button>
          ))}
        </div>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

export function RotationForm({ open, onOpenChange, rotation, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; rotation?: ChoreRotation; onSaved?: (id: string) => void }) {
  const { householdId, members, settings, memberName } = useHousehold()
  const create = useHouseRpc<Record<string, unknown>, string>('create_chore_rotation', 'Rotation created — turns are on the board')
  const update = useHouseRpc<Record<string, unknown>>('update_chore_rotation', 'Rotation updated')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })
  const [order, setOrder] = useState<string[]>([])
  const [nextId, setNextId] = useState<string | undefined>()
  const [length, setLength] = useState<'day' | 'period'>('period')

  useEffect(() => {
    if (!open) return
    if (rotation) {
      const active = rotation.member_order.filter((id) => members.some((m) => m.id === id))
      setOrder(active)
      setNextId(rotation.next_member_id ?? active[0])
      setLength(rotation.turn_length)
      form.reset({ title: rotation.title, description: rotation.description ?? '', category: rotation.category, priority: rotation.priority, frequency: rotation.frequency, interval: String(rotation.interval_count), date: rotation.next_due ?? todayISO(), remind: rotation.remind_days_before === null ? NONE : String(rotation.remind_days_before) })
    } else {
      setOrder(members.map((m) => m.id))
      setNextId(undefined)
      setLength('period')
      // Whole-week turns start on the house's first day of the week (this week's).
      const t = new Date()
      const back = (t.getDay() - (settings?.week_starts_on ?? 1) + 7) % 7
      form.reset({ title: '', description: '', category: 'kitchen', priority: 'medium', frequency: 'weekly', interval: '1', date: toISODate(new Date(t.getFullYear(), t.getMonth(), t.getDate() - back)), remind: NONE })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const [freq, interval, date] = form.watch(['frequency', 'interval', 'date'])
  const turnLength = freq === 'daily' ? 'day' : length
  const periodWord = freq === 'monthly' ? 'month' : 'week'
  const effectiveNext = rotation ? (nextId && order.includes(nextId) ? nextId : order[0]) : order[0]
  const preview = useMemo(() => {
    const k = Number(interval)
    if (!date || !order.length || !(k >= 1 && k <= 12)) return []
    const start = Math.max(0, order.indexOf(effectiveNext ?? order[0]))
    return projectTurns({ id: 'preview', frequency: freq as Frequency, interval_count: k, anchor_date: date, anchor_seq: 0, generated_count: 0, member_order: order, next_index: start, is_active: true, turn_length: turnLength }, '9999-12-31', 4)
  }, [freq, interval, date, order, effectiveNext, turnLength])
  const periodHint = turnLength === 'period' && preview[0] ? `Each turn runs ${formatDate(preview[0].due, freq === 'monthly' ? "'the' do" : 'EEEE')} to ${formatDate(preview[0].end, freq === 'monthly' ? "'the' do" : 'EEEE')}` : undefined

  const submit = form.handleSubmit(async (v) => {
    if (!order.length) return
    const common = { p_title: v.title, p_description: v.description || null, p_category: v.category, p_priority: v.priority, p_frequency: v.frequency, p_interval: Number(v.interval), p_members: order, p_remind_days_before: toRemind(v.remind), p_turn_length: turnLength }
    try {
      if (rotation) {
        await update.mutateAsync({ p_rotation: rotation.id, ...common, p_next_due: v.date, p_next_member: effectiveNext })
        onSaved?.(rotation.id)
      } else {
        onSaved?.(await create.mutateAsync({ p_household: householdId, ...common, p_start_date: v.date }))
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
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{rotation ? 'Edit rotation' : 'New rotation'}</DialogTitle>
          <DialogDescription>A repeating chore that takes turns between housemates. Covering someone’s turn never changes the order.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Chore" error={e.title?.message} htmlFor="rot-title" className="sm:col-span-2">
              <Input id="rot-title" placeholder="e.g. Clean the bathroom" autoFocus {...form.register('title')} />
            </Field>
            <Field label="Area">
              <Controller control={form.control} name="category" render={({ field }) => <OptionSelect options={CHORE_CATEGORY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Priority">
              <Controller control={form.control} name="priority" render={({ field }) => <OptionSelect options={PRIORITY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Repeats every" error={e.interval?.message}>
              <div className="flex gap-2">
                <Input className="w-20 tabular" inputMode="numeric" aria-label="Interval" {...form.register('interval')} />
                <div className="flex-1">
                  <Controller control={form.control} name="frequency" render={({ field }) => <OptionSelect options={FREQ_OPTIONS} value={field.value} onChange={field.onChange} />} />
                </div>
              </div>
            </Field>
            {freq !== 'daily' && (
              <Field label="Each turn lasts" className="sm:col-span-2" hint={turnLength === 'period' ? `This ${periodWord} it’s one person’s job, next ${periodWord} the next person’s. It shows on the board for the whole ${periodWord}.` : 'Due on one day, e.g. bin day.'}>
                <div className="flex gap-2" role="radiogroup" aria-label="Each turn lasts">
                  {(['period', 'day'] as const).map((l) => (
                    <Button key={l} type="button" role="radio" aria-checked={length === l} variant={length === l ? 'secondary' : 'outline'} className="flex-1" onClick={() => setLength(l)}>
                      {l === 'period' ? `The whole ${periodWord}` : 'One day'}
                    </Button>
                  ))}
                </div>
              </Field>
            )}
            <Field
              label={turnLength === 'period' ? (rotation ? 'Next new turn starts on' : 'First turn starts on') : rotation ? 'Next new turn on' : 'First turn on'}
              error={e.date?.message}
              htmlFor="rot-date"
              hint={rotation ? `${periodHint ? periodHint + '. ' : ''}Turns already on the board keep their dates.` : periodHint ?? (date ? describeSchedule(freq as Frequency, Number(interval) || 1, date) : undefined)}
            >
              <Input id="rot-date" type="date" {...form.register('date')} />
            </Field>
            {/* Whole-period turns remind the person for their whole turn, so a "days before" setting doesn't apply. */}
            {turnLength === 'day' && (
              <Field label="Reminder" className="sm:col-span-2">
                <Controller control={form.control} name="remind" render={({ field }) => <OptionSelect options={reminderOptions(settings?.chore_reminder_days ?? 1)} value={field.value ?? NONE} onChange={field.onChange} />} />
              </Field>
            )}
          </div>
          <div className="grid gap-5 sm:grid-cols-[1fr_220px]">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Turn order</h3>
              <MemberOrder order={order} onChange={setOrder} nextId={rotation ? effectiveNext : undefined} onNext={rotation ? setNextId : undefined} error={order.length ? undefined : 'Add at least one housemate'} />
            </div>
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{rotation ? 'Next new turns' : 'First turns'}</h3>
              {preview.length ? (
                <ul className="space-y-1.5 text-sm">
                  {preview.map((t) => (
                    <li key={t.seq} className="flex justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5">
                      <span className="text-muted-foreground">{turnLength === 'period' ? `${formatDate(t.due, 'd MMM')} – ${formatDate(t.end, 'd MMM')}` : formatDate(t.due, 'EEE d MMM')}</span>
                      <span className="font-medium">{memberName(t.memberId)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">Pick a date and at least one person.</p>
              )}
            </div>
          </div>
          <Field label="Details (optional)">
            <Textarea rows={2} placeholder="What “done” means, e.g. sink, toilet, shower and floor" {...form.register('description')} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !order.length}>{busy && <Loader2 className="animate-spin" />} {rotation ? 'Save rotation' : 'Create rotation'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
