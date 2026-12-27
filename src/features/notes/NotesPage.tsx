import { useState } from 'react'
import { NotebookPen, Pencil, Plus, Trash2 } from 'lucide-react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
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
        <ul className="rows border-t">
          {notes.data.map((n) => (
            <li key={n.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5 px-3 py-4 md:grid-cols-[14rem_minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <h2 className="break-words font-semibold">{n.title}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">Updated {formatDate(n.updated_at)}</p>
              </div>
              <p className="col-span-2 max-w-[68ch] whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed md:col-span-1">{n.body}</p>
              <div className="col-start-2 row-start-1 flex items-start md:col-start-3">
                <Button size="icon-sm" variant="ghost" onClick={() => setEditing(n)} disabled={!online} aria-label={`Edit ${n.title}`}><Pencil /></Button>
                {(isOwner || n.created_by === session?.user.id) && (
                  <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => setDeleting(n)} disabled={!online} aria-label={`Delete ${n.title}`}><Trash2 /></Button>
                )}
              </div>
            </li>
          ))}
        </ul>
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
