import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { format } from 'date-fns'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { isValidMoneyInput } from '@/lib/money'
import type { MaintenanceIssue } from '@/lib/types'
import { Field, MoneyInput, OptionSelect } from '@/features/finance/forms'
import { PRIORITY_OPTIONS, useHouseRpc } from '@/features/chores/api'
import { ISSUE_CATEGORY_OPTIONS, RESPONSIBILITY, RESPONSIBILITY_OPTIONS } from '@/features/house/api'

const NONE = '__none'

const schema = z.object({
  title: z.string().trim().min(1, 'What needs fixing?').max(160),
  description: z.string().trim().max(3000).optional(),
  category: z.string().min(1),
  location: z.string().trim().max(80).optional(),
  priority: z.string().min(1),
  responsibility: z.string().min(1),
  assigned: z.string().optional(),
  contractor_name: z.string().trim().max(120).optional(),
  contractor_phone: z.string().trim().refine((v) => !v || /^[+\d][\d\s-]{6,19}$/.test(v), 'Enter a valid phone number').optional(),
  scheduled_for: z.string().optional(),
  estimated_cost: z.string().trim().refine((v) => !v || isValidMoneyInput(v), 'Enter an amount like 120.00').optional(),
})
type In = z.input<typeof schema>

export function IssueForm({ open, onOpenChange, issue, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; issue?: MaintenanceIssue; onSaved?: (id: string) => void }) {
  const { householdId, members, memberName } = useHousehold()
  const report = useHouseRpc<Record<string, unknown>, string>('report_issue', 'Repair reported')
  const update = useHouseRpc<Record<string, unknown>>('update_issue', 'Repair updated')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!open) return
    form.reset(
      issue
        ? {
            title: issue.title, description: issue.description ?? '', category: issue.category, location: issue.location ?? '', priority: issue.priority,
            responsibility: issue.responsibility, assigned: issue.assigned_member_id ?? NONE, contractor_name: issue.contractor_name ?? '',
            contractor_phone: issue.contractor_phone ?? '', scheduled_for: issue.scheduled_for ? format(new Date(issue.scheduled_for), "yyyy-MM-dd'T'HH:mm") : '',
            estimated_cost: issue.estimated_cost === null ? '' : String(issue.estimated_cost),
          }
        : { title: '', description: '', category: 'other', location: '', priority: 'medium', responsibility: 'undecided', assigned: NONE, contractor_name: '', contractor_phone: '', scheduled_for: '', estimated_cost: '' },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const responsibility = form.watch('responsibility') as keyof typeof RESPONSIBILITY

  const submit = form.handleSubmit(async (v) => {
    const common = {
      p_title: v.title, p_description: v.description || null, p_category: v.category, p_location: v.location || null, p_priority: v.priority,
      p_responsibility: v.responsibility, p_assigned_member: v.assigned && v.assigned !== NONE ? v.assigned : null,
    }
    try {
      if (issue) {
        await update.mutateAsync({
          p_issue: issue.id, ...common, p_contractor_name: v.contractor_name || null, p_contractor_phone: v.contractor_phone || null,
          p_scheduled_for: v.scheduled_for ? new Date(v.scheduled_for).toISOString() : null, p_estimated_cost: v.estimated_cost || null,
        })
        onSaved?.(issue.id)
      } else {
        onSaved?.(await report.mutateAsync({ p_household: householdId, ...common }))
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
          <DialogTitle>{issue ? 'Edit repair' : 'Report something broken'}</DialogTitle>
          <DialogDescription>{issue ? 'Contractor, visit time and costs can be filled in as things progress.' : 'Leaks, broken appliances, aircon, pests… Add photos on the next screen.'}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="What needs fixing?" error={e.title?.message} htmlFor="issue-title" className="sm:col-span-2">
              <Input id="issue-title" placeholder="e.g. Kitchen tap dripping" autoFocus {...form.register('title')} />
            </Field>
            <Field label="Type">
              <Controller control={form.control} name="category" render={({ field }) => <OptionSelect options={ISSUE_CATEGORY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Where" htmlFor="issue-loc">
              <Input id="issue-loc" placeholder="e.g. Kitchen, Ben’s room" {...form.register('location')} />
            </Field>
            <Field label="Priority">
              <Controller control={form.control} name="priority" render={({ field }) => <OptionSelect options={PRIORITY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Who pays?" hint={RESPONSIBILITY[responsibility]?.hint}>
              <Controller control={form.control} name="responsibility" render={({ field }) => <OptionSelect options={RESPONSIBILITY_OPTIONS} value={field.value} onChange={field.onChange} />} />
            </Field>
            <Field label="Who’s following it up?" className="sm:col-span-2" hint="The housemate who talks to the landlord or contractor">
              <Controller control={form.control} name="assigned" render={({ field }) => <OptionSelect options={[{ value: NONE, label: 'No one yet' }, ...members.map((m) => ({ value: m.id, label: memberName(m.id) }))]} value={field.value ?? NONE} onChange={field.onChange} />} />
            </Field>
          </div>
          {issue && (
            <div className="grid gap-4 rounded-lg border p-3 sm:grid-cols-2">
              <Field label="Contractor (optional)" htmlFor="issue-contractor">
                <Input id="issue-contractor" placeholder="e.g. Ah Seng Plumbing" {...form.register('contractor_name')} />
              </Field>
              <Field label="Contractor phone" error={e.contractor_phone?.message} htmlFor="issue-phone">
                <Input id="issue-phone" type="tel" placeholder="+60 12-345 6789" {...form.register('contractor_phone')} />
              </Field>
              <Field label="Visit / appointment" htmlFor="issue-when" hint="Shows on the calendar. Setting it marks the repair as scheduled.">
                <Input id="issue-when" type="datetime-local" {...form.register('scheduled_for')} />
              </Field>
              <Field label="Estimated cost" error={e.estimated_cost?.message} htmlFor="issue-est">
                <MoneyInput id="issue-est" {...form.register('estimated_cost')} />
              </Field>
            </div>
          )}
          <Field label="Details (optional)">
            <Textarea rows={3} placeholder="When it started, what you’ve tried, best times for a visit…" {...form.register('description')} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {issue ? 'Save' : 'Report'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
