import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { cn } from '@/lib/utils'
import type { Remark, RemarkKind } from '@/lib/types'
import { Field } from '@/features/finance/forms'
import { useHouseRpc } from '@/features/chores/api'
import { REMARK_KINDS } from '@/features/house/api'

const schema = z.object({
  kind: z.enum(['feedback', 'complaint', 'suggestion', 'question']),
  title: z.string().trim().min(1, 'Sum it up in a few words').max(160),
  body: z.string().trim().max(3000).optional(),
})
type In = z.input<typeof schema>

const HINTS: Record<RemarkKind, string> = {
  feedback: 'Something that’s working well, or could be better',
  complaint: 'Something that bothers you and needs sorting out',
  suggestion: 'An idea for the house',
  question: 'Something you want the others’ views on',
}

export function RemarkForm({ open, onOpenChange, remark, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; remark?: Remark; onSaved?: (id: string) => void }) {
  const { householdId } = useHousehold()
  const create = useHouseRpc<Record<string, unknown>, string>('create_remark', 'Shared with the house')
  const update = useHouseRpc<Record<string, unknown>>('update_remark', 'Updated')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (open) form.reset(remark ? { kind: remark.kind, title: remark.title, body: remark.body ?? '' } : { kind: 'suggestion', title: '', body: '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const kind = form.watch('kind')

  const submit = form.handleSubmit(async (v) => {
    try {
      if (remark) {
        await update.mutateAsync({ p_remark: remark.id, p_kind: v.kind, p_title: v.title, p_body: v.body || null })
        onSaved?.(remark.id)
      } else {
        onSaved?.(await create.mutateAsync({ p_household: householdId, p_kind: v.kind, p_title: v.title, p_body: v.body || null }))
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
          <DialogTitle>{remark ? 'Edit remark' : 'Raise something with the house'}</DialogTitle>
          <DialogDescription>Talk it through in the comments and record what you agree. It can become a chore or a repair.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Type">
            {(Object.keys(REMARK_KINDS) as RemarkKind[]).map((k) => {
              const meta = REMARK_KINDS[k]
              const Icon = meta.icon
              return (
                <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => form.setValue('kind', k)} className={cn('flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs font-medium transition-colors', kind === k ? 'border-primary/50 bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-muted/50')}>
                  <Icon className="size-4" style={{ color: meta.color }} /> {meta.label}
                </button>
              )
            })}
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{HINTS[kind]}</p>
          <Field label="In a few words" error={e.title?.message} htmlFor="remark-title">
            <Input id="remark-title" placeholder="e.g. Can we get a second rack for shoes?" autoFocus {...form.register('title')} />
          </Field>
          <Field label="Details (optional)" htmlFor="remark-body">
            <Textarea id="remark-body" rows={4} {...form.register('body')} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {remark ? 'Save' : 'Share'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
