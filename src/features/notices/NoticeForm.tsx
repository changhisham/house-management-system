import { useEffect } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import type { Announcement } from '@/lib/types'
import { Field } from '@/features/finance/forms'
import { useHouseRpc } from '@/features/chores/api'

const schema = z.object({
  title: z.string().trim().min(1, 'Give it a title').max(160),
  body: z.string().trim().min(1, 'Write the notice').max(5000),
  pinned: z.boolean(),
  important: z.boolean(),
})
type In = z.input<typeof schema>

function SwitchRow({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </label>
  )
}

export function NoticeForm({ open, onOpenChange, notice, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; notice?: Announcement; onSaved?: (id: string) => void }) {
  const { householdId } = useHousehold()
  const post = useHouseRpc<Record<string, unknown>, string>('post_announcement', 'Notice posted')
  const update = useHouseRpc<Record<string, unknown>>('update_announcement', 'Notice updated')
  const form = useForm<In, unknown, z.output<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (open) form.reset(notice ? { title: notice.title, body: notice.body, pinned: Boolean(notice.pinned_at), important: notice.is_important } : { title: '', body: '', pinned: false, important: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const submit = form.handleSubmit(async (v) => {
    try {
      if (notice) {
        await update.mutateAsync({ p_announcement: notice.id, p_title: v.title, p_body: v.body, p_important: v.important })
        onSaved?.(notice.id)
      } else {
        onSaved?.(await post.mutateAsync({ p_household: householdId, p_title: v.title, p_body: v.body, p_pinned: v.pinned, p_important: v.important }))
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
          <DialogTitle>{notice ? 'Edit notice' : 'Post a notice'}</DialogTitle>
          <DialogDescription>House news for everyone: a water cut, house rules, a parcel at the guardhouse.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Title" error={e.title?.message} htmlFor="notice-title">
            <Input id="notice-title" placeholder="e.g. Water cut this Saturday" autoFocus {...form.register('title')} />
          </Field>
          <Field label="Message" error={e.body?.message} htmlFor="notice-body">
            <Textarea id="notice-body" rows={6} {...form.register('body')} />
          </Field>
          <Controller control={form.control} name="important" render={({ field }) => <SwitchRow id="notice-important" label="Important" hint="Highlighted for everyone until they’ve read it" checked={field.value} onChange={field.onChange} />} />
          {!notice && <Controller control={form.control} name="pinned" render={({ field }) => <SwitchRow id="notice-pinned" label="Pin to the top" hint="For things that stay relevant, like house rules or the Wi-Fi password" checked={field.value} onChange={field.onChange} />} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {notice ? 'Save' : 'Post'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
