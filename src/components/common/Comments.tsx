import { useState } from 'react'
import { Loader2, MessageSquare, Pencil, Reply, Send, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { cn } from '@/lib/utils'
import type { Comment } from '@/lib/types'
import { useComments, useHouseRpc } from '@/features/chores/api'
import { ConfirmDialog } from './ConfirmDialog'
import { MemberAvatar } from './display'
import { LoadingState } from './states'

function Composer({ onSubmit, placeholder, autoFocus, initial = '', submitLabel = 'Post', onCancel }: { onSubmit: (body: string) => Promise<unknown>; placeholder: string; autoFocus?: boolean; initial?: string; submitLabel?: string; onCancel?: () => void }) {
  const [body, setBody] = useState(initial)
  const [busy, setBusy] = useState(false)
  const online = useOnline()
  const send = async () => {
    if (!body.trim() || busy) return
    setBusy(true)
    try {
      await onSubmit(body.trim())
      setBody('')
    } catch {
      /* toast shown */
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      <Textarea
        rows={2}
        value={body}
        maxLength={2000}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void send()
          }
        }}
      />
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto hidden text-xs text-muted-foreground sm:inline">Ctrl + Enter to send</span>
        {onCancel && <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>}
        <Button size="sm" onClick={send} disabled={!online || busy || !body.trim() || body.trim() === initial.trim()}>
          {busy ? <Loader2 className="animate-spin" /> : <Send />} {submitLabel}
        </Button>
      </div>
    </div>
  )
}

function CommentItem({ c, replies, onReply, isReply }: { c: Comment; replies: Comment[]; onReply?: () => void; isReply?: boolean }) {
  const { me, isOwner, member, memberName } = useHousehold()
  const online = useOnline()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const edit = useHouseRpc('edit_comment', 'Comment updated')
  const remove = useHouseRpc('delete_comment', 'Comment deleted')
  const mine = c.author_member_id === me?.id
  const author = member(c.author_member_id)
  return (
    <div className={cn('flex gap-3', isReply && 'mt-3')}>
      <MemberAvatar name={memberName(c.author_member_id)} color={author?.color} size={isReply ? 'sm' : 'md'} />
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-medium">{memberName(c.author_member_id)}</span>{' '}
          <span className="text-xs text-muted-foreground" title={formatDateTime(c.created_at)}>{formatRelative(c.created_at)}{c.edited_at && ' · edited'}</span>
        </p>
        {c.deleted_at ? (
          <p className="text-sm italic text-muted-foreground">Comment deleted</p>
        ) : editing ? (
          <div className="mt-1">
            <Composer initial={c.body} placeholder="Edit your comment" autoFocus submitLabel="Save" onCancel={() => setEditing(false)} onSubmit={(body) => edit.mutateAsync({ p_comment: c.id, p_body: body }).then(() => setEditing(false))} />
          </div>
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm">{c.body}</p>
        )}
        {!c.deleted_at && !editing && online && (
          <div className="mt-1 flex gap-1">
            {onReply && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={onReply}><Reply /> Reply</Button>}
            {mine && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => setEditing(true)}><Pencil /> Edit</Button>}
            {(mine || isOwner) && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => setDeleting(true)}><Trash2 /> Delete</Button>}
          </div>
        )}
        {replies.length > 0 && (
          <ul className="border-l pl-3">
            {replies.map((r) => <li key={r.id}><CommentItem c={r} replies={[]} isReply /></li>)}
          </ul>
        )}
      </div>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title="Delete this comment?" description="Housemates will see that a comment was deleted." confirmLabel="Delete" destructive onConfirm={() => remove.mutateAsync({ p_comment: c.id })} />
    </div>
  )
}

/** Discussion under a chore or event. Replies are one level deep. */
export function CommentThread({ targetType, targetId, title = 'Comments' }: { targetType: Comment['target_type']; targetId: string; title?: string }) {
  const { householdId } = useHousehold()
  const comments = useComments(targetType, targetId)
  const add = useHouseRpc<Record<string, unknown>, string>('add_comment')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const all = comments.data ?? []
  const top = all.filter((c) => !c.parent_id)
  const post = (body: string, parent?: string) => add.mutateAsync({ p_household: householdId, p_target_type: targetType, p_target_id: targetId, p_body: body, p_parent: parent ?? null })
  return (
    <section className="space-y-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><MessageSquare className="size-4 text-muted-foreground" /> {title}{all.length > 0 && <span className="font-normal text-muted-foreground">· {all.filter((c) => !c.deleted_at).length}</span>}</h3>
      {comments.isLoading ? (
        <LoadingState rows={2} />
      ) : top.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="space-y-4">
          {top.map((c) => (
            <li key={c.id}>
              <CommentItem c={c} replies={all.filter((r) => r.parent_id === c.id)} onReply={() => setReplyTo(c.id)} />
              {replyTo === c.id && (
                <div className="ml-11 mt-2">
                  <Composer placeholder="Write a reply" autoFocus submitLabel="Reply" onCancel={() => setReplyTo(null)} onSubmit={(b) => post(b, c.id).then(() => setReplyTo(null))} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <Composer placeholder="Add a comment" onSubmit={(b) => post(b)} />
    </section>
  )
}
