import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { memberDisplayName, useHousehold } from '@/hooks/useHousehold'
import type { Chore } from '@/lib/types'
import { Field, OptionSelect } from '@/features/finance/forms'
import { CHORE_CATEGORY_OPTIONS, PRIORITY_OPTIONS, useHouseRpc } from './api'

export const NONE = '__none'

export function reminderOptions(houseDefault: number) {
  return [
    { value: NONE, label: `House default (${houseDefault === 0 ? 'on the day' : `${houseDefault} day${houseDefault === 1 ? '' : 's'} before`})` },
    { value: '0', label: 'On the day' },
    { value: '1', label: '1 day before' },
    { value: '2', label: '2 days before' },
    { value: '3', label: '3 days before' },
    { value: '7', label: '1 week before' },
  ]
}

export const toRemind = (v: string | undefined) => (!v || v === NONE ? null : Number(v))

const schema = z.object({
  title: z.string().trim().min(1, 'What needs doing?').max(120),
  description: z.string().trim().max(1000).optional(),
  category: z.string().min(1),
  priority: z.string().min(1),
  due_date: z.string().optional(),
  assigned: z.string().optional(),
  remind: z.string().optional(),
})
type In = z.input<typeof schema>

/** Create a one-off chore, or edit any chore's details. */
export function ChoreForm({ open, onOpenChange, chore, onSaved, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; chore?: Chore; onSaved?: (id: string) => void; defaults?: { due_date?: string } }) {
  const { householdId, members, me, settings } = useHousehold()
  const create = useHouseRpc<Record<string, unknown>, string>('create_chore', 'Chore added')
  const update = useHouseRpc<Record<string, unknown>>('update_chore', 'Chore updated')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })
  const isTurn = Boolean(chore?.rotation_id)

  useEffect(() => {
    if (!open) return
    form.reset(
      chore
        ? { title: chore.title, description: chore.description ?? '', category: chore.category, priority: chore.priority, due_date: chore.due_date ?? '', assigned: chore.assigned_member_id ?? NONE, remind: chore.remind_days_before === null ? NONE : String(chore.remind_days_before) }
        : { title: '', description: '', category: 'other', priority: 'medium', due_date: defaults?.due_date ?? '', assigned: me?.id ?? NONE, remind: NONE },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const submit = form.handleSubmit(async (v) => {
    const common = { p_title: v.title, p_description: v.description || null, p_category: v.category, p_priority: v.priority, p_due_date: v.due_date || null, p_remind_days_before: toRemind(v.remind) }
    try {
      if (chore) {
        await update.mutateAsync({ p_chore: chore.id, ...common })
        onSaved?.(chore.id)
      } else {
        const id = await create.mutateAsync({ p_household: householdId, ...common, p_assigned_member: v.assigned && v.assigned !== NONE ? v.assigned : null })
        onSaved?.(id)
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
          <DialogTitle>{chore ? 'Edit chore' : 'New chore'}</DialogTitle>
          <DialogDescription>{chore ? (isTurn ? 'This is a rotation turn: its date and person come from the rotation.' : 'Change the details. Use Reassign to change who does it.') : 'A one-off job. For something that repeats, create a rotation instead.'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="What needs doing?" error={e.title?.message} htmlFor="chore-title">
            <Input id="chore-title" placeholder="e.g. Defrost the freezer" autoFocus {...form.register('title')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Area">
              <Controller control={form.control} name="category" render={({ field }) => <OptionSelect options={CHORE_CATEGORY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Priority">
              <Controller control={form.control} name="priority" render={({ field }) => <OptionSelect options={PRIORITY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Due date (optional)" htmlFor="chore-due" hint={isTurn ? 'Set by the rotation' : undefined}>
              <Input id="chore-due" type="date" disabled={isTurn} {...form.register('due_date')} />
            </Field>
            <Field label="Reminder">
              <Controller control={form.control} name="remind" render={({ field }) => <OptionSelect options={reminderOptions(settings?.chore_reminder_days ?? 1)} value={field.value ?? NONE} onChange={field.onChange} />} />
            </Field>
            {!chore && (
              <Field label="Who does it?" className="sm:col-span-2">
                <Controller
                  control={form.control}
                  name="assigned"
                  render={({ field }) => (
                    <OptionSelect options={[{ value: NONE, label: 'Unassigned (anyone)' }, ...members.map((m) => ({ value: m.id, label: m.id === me?.id ? `${memberDisplayName(m)} (me)` : memberDisplayName(m) }))]} value={field.value ?? NONE} onChange={field.onChange} />
                  )}
                />
              </Field>
            )}
          </div>
          <Field label="Details (optional)">
            <Textarea rows={2} placeholder="Anything that helps, e.g. where the supplies are" {...form.register('description')} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {chore ? 'Save' : 'Add chore'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
