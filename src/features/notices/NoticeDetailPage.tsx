import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Attachments } from '@/components/common/Attachments'
import { CommentThread } from '@/components/common/Comments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { MemberAvatar, StatusBadge } from '@/components/common/display'
import { ErrorState, PageLoading } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { useHouseRpc } from '@/features/chores/api'
import { useAnnouncement, useAnnouncementReads } from '@/features/house/api'
import { NoticeForm } from './NoticeForm'
import { useMarkRead } from './NoticesPage'

export default function NoticeDetailPage() {
  const { id = '' } = useParams()
  const notice = useAnnouncement(id)
  const reads = useAnnouncementReads()
  const navigate = useNavigate()
  const online = useOnline()
  const { householdId, me, isOwner, members, memberName, member } = useHousehold()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const pin = useHouseRpc<Record<string, unknown>>('set_announcement_pinned', (_r, v) => (v.p_pinned ? 'Pinned to the top' : 'Unpinned'))
  const remove = useHouseRpc('delete_announcement', 'Notice deleted', () => navigate('/notices', { replace: true }))
  useMarkRead(notice.data && !notice.data.read_by_me ? [notice.data.id] : [])

  if (notice.isLoading) return <PageLoading />
  if (notice.error || !notice.data) return <ErrorState error={notice.error ?? 'Notice not found'} onRetry={() => notice.refetch()} />
  const n = notice.data
  const mine = n.author_member_id === me?.id
  const canManage = mine || isOwner
  const readBy = new Map((reads.data ?? []).filter((r) => r.announcement_id === n.id).map((r) => [r.member_id, r.read_at]))

  return (
    <>
      <PageHeader
        back={{ to: '/notices', label: 'Notice board' }}
        title={n.title}
        badge={<>{n.is_important && <StatusBadge status="important" label="Important" tone="amber" />}{n.pinned_at && <StatusBadge status="pinned" label="Pinned" tone="teal" />}</>}
        actions={
          <>
            {canManage && <Button variant="outline" onClick={() => pin.mutate({ p_announcement: n.id, p_pinned: !n.pinned_at })} disabled={!online || pin.isPending}>{n.pinned_at ? <><PinOff /> Unpin</> : <><Pin /> Pin</>}</Button>}
            {mine && <Button variant="outline" onClick={() => setEditing(true)} disabled={!online}><Pencil /> Edit</Button>}
            {canManage && <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete</Button>}
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card className="gap-4 p-5">
            <div className="flex items-center gap-2.5">
              <MemberAvatar name={memberName(n.author_member_id)} color={member(n.author_member_id)?.color} />
              <div>
                <p className="text-sm font-medium">{memberName(n.author_member_id)}</p>
                <p className="text-xs text-muted-foreground">{formatDateTime(n.created_at)}{n.edited_at && ` · edited ${formatRelative(n.edited_at)}`}</p>
              </div>
            </div>
            <p className="whitespace-pre-wrap break-words">{n.body}</p>
          </Card>
          <Card className="p-5">
            <CommentThread targetType="announcement" targetId={n.id} />
          </Card>
        </div>
        <div className="space-y-5">
          <Card className="gap-3 p-4">
            <h3 className="text-sm font-semibold">Read by</h3>
            <ul className="space-y-2">
              {members.map((m) => (
                <li key={m.id} className="flex items-center gap-2.5 text-sm">
                  <MemberAvatar name={memberName(m.id)} color={m.color} size="sm" />
                  <span className="flex-1">{memberName(m.id)}</span>
                  {readBy.has(m.id) ? <span className="text-xs text-success" title={formatDateTime(readBy.get(m.id))}>Read {formatRelative(readBy.get(m.id))}</span> : <span className="text-xs text-muted-foreground">Not yet</span>}
                </li>
              ))}
            </ul>
          </Card>
          <Card className="gap-0 p-4">
            <Attachments householdId={householdId} entityType="announcement" entityId={n.id} canEdit={online && mine} label="Attachments" />
          </Card>
        </div>
      </div>
      <NoticeForm open={editing} onOpenChange={setEditing} notice={n} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete “${n.title}”?`} description="It’s removed from the board for everyone, along with its comments." confirmLabel="Delete notice" destructive onConfirm={() => remove.mutateAsync({ p_announcement: n.id })} />
    </>
  )
}
