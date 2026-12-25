import { useState } from 'react'
import { NotebookPen, Pencil, Plus, Trash2 } from 'lucide-react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { FormDialog } from '@/components/common/FormDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useRows } from '@/hooks/useData'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import type { HouseNote } from '@/lib/types'
import { useHouseKey, useHouseRpc } from '@/features/chores/api'

const schema = z.object({
  title: z.string().trim().min(1, 'Give it a title').max(120),
  body: z.string().trim().min(1, 'Write the note').max(5000),
})

export default function NotesPage() {
  const key = useHouseKey()
  const notes = useRows<HouseNote>([...key, 'notes'], () => supabase.from('house_notes').select('*').eq('household_id', key[1]).order('title'), Boolean(key[1]))
  const { householdId, isOwner } = useHousehold()
  const { session } = useAuth()
  const online = useOnline()
  const [editing, setEditing] = useState<HouseNote | 'new' | null>(null)
  const [deleting, setDeleting] = useState<HouseNote | null>(null)
  const save = useHouseRpc<Record<string, unknown>>('save_house_note', 'Note saved')
  const remove = useHouseRpc<Record<string, unknown>>('delete_house_note', 'Note deleted')
  const note = editing === 'new' ? null : editing

  const add = <Button onClick={() => setEditing('new')} disabled={!online}><Plus /> Add note</Button>
  return (
    <>
      <PageHeader title="House notes" description="Account numbers, passwords and contacts the house needs. Every housemate can see and edit them." actions={add} />
      {notes.isLoading ? (
        <LoadingState rows={4} />
      ) : notes.error ? (
        <ErrorState error={notes.error} onRetry={() => notes.refetch()} />
      ) : !notes.data?.length ? (
        <EmptyState icon={NotebookPen} title="No notes yet" description="Save the TNB and water account numbers, the Wi-Fi password or the guardhouse phone, so nobody has to ask." action={add} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {notes.data.map((n) => (
            <Card key={n.id} className="gap-2 p-4">
              <div className="flex items-start gap-1">
                <h2 className="min-w-0 flex-1 break-words font-semibold">{n.title}</h2>
                <Button size="icon" variant="ghost" className="size-8" onClick={() => setEditing(n)} disabled={!online} aria-label={`Edit ${n.title}`}><Pencil /></Button>
                {(isOwner || n.created_by === session?.user.id) && (
                  <Button size="icon" variant="ghost" className="size-8 text-destructive hover:text-destructive" onClick={() => setDeleting(n)} disabled={!online} aria-label={`Delete ${n.title}`}><Trash2 /></Button>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{n.body}</p>
              <p className="mt-auto text-xs text-muted-foreground">Updated {formatDate(n.updated_at)}</p>
            </Card>
          ))}
        </div>
      )}
      <FormDialog
        open={Boolean(editing)}
        onOpenChange={(o) => !o && setEditing(null)}
        title={note ? 'Edit note' : 'Add a house note'}
        description="Every housemate can see this."
        fields={[
          { name: 'title', label: 'Title', placeholder: 'e.g. TNB electricity', span: 2 },
          { name: 'body', label: 'Note', type: 'textarea', placeholder: 'e.g. Account no. 2200 1234 5678' },
        ]}
        schema={schema}
        defaultValues={{ title: note?.title ?? '', body: note?.body ?? '' }}
        onSubmit={(v) => save.mutateAsync({ p_household: householdId, p_title: v.title, p_body: v.body, p_note: note?.id ?? null })}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this note?"
        description={`“${deleting?.title}” will be gone for everyone. This can’t be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => remove.mutateAsync({ p_note: deleting!.id })}
      />
    </>
  )
}
