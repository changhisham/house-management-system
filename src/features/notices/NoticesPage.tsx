import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCheck, Megaphone, MessageSquare, Pin, Plus } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { MemberAvatar, StatusBadge } from '@/components/common/display'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { rpc } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { cn } from '@/lib/utils'
import type { Announcement, AnnouncementRead } from '@/lib/types'
import { useAnnouncementReads, useAnnouncements } from '@/features/house/api'
import { NoticeForm } from './NoticeForm'

export function SeenBy({ notice, reads }: { notice: Announcement; reads: AnnouncementRead[] }) {
  const { members, memberName, member } = useHousehold()
  const seen = reads.filter((r) => r.announcement_id === notice.id && members.some((m) => m.id === r.member_id))
  const all = seen.length >= members.length
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={seen.map((r) => memberName(r.member_id)).join(', ')}>
      <span className="flex -space-x-1.5">
        {seen.slice(0, 4).map((r) => <MemberAvatar key={r.member_id} name={memberName(r.member_id)} color={member(r.member_id)?.color} size="sm" className="ring-2 ring-card" />)}
      </span>
      {all ? 'Seen by everyone' : `Seen by ${seen.length} of ${members.length}`}
    </span>
  )
}

/** Marks what you've opened as read, once, shortly after it's on screen. */
export function useMarkRead(ids: string[]) {
  const { householdId } = useHousehold()
  const qc = useQueryClient()
  const done = useRef(new Set<string>())
  const key = [...ids].sort().join(',')
  useEffect(() => {
    if (!key || !householdId || !navigator.onLine) return
    const list = key.split(',').filter((i) => !done.current.has(i))
    if (!list.length) return
    const t = setTimeout(() => {
      list.forEach((i) => done.current.add(i))
      rpc('mark_announcements_read', { p_household: householdId, p_announcements: list })
        .then(() => Promise.all(['announcement', 'announcements', 'announcement-reads'].map((k) => qc.invalidateQueries({ queryKey: ['house', householdId, k] }))))
        .catch(() => list.forEach((i) => done.current.delete(i)))
    }, 1200)
    return () => clearTimeout(t)
  }, [key, householdId, qc])
}

function NoticeCard({ n, reads, wasUnread }: { n: Announcement; reads: AnnouncementRead[]; wasUnread: boolean }) {
  const { memberName, member } = useHousehold()
  return (
    <Card className={cn('gap-3 p-4 transition-colors hover:border-primary/40', n.is_important && 'border-warning/40 bg-warning/[0.03]', wasUnread && 'ring-1 ring-primary/30')}>
      <div className="flex items-center gap-2.5">
        <MemberAvatar name={memberName(n.author_member_id)} color={member(n.author_member_id)?.color} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{memberName(n.author_member_id)}</p>
          <p className="text-xs text-muted-foreground" title={formatDateTime(n.created_at)}>{formatRelative(n.created_at)}{n.edited_at && ' · edited'}</p>
        </div>
        {wasUnread && <span className="flex items-center gap-1 text-xs font-medium text-primary"><span className="size-2 rounded-full bg-primary" /> New</span>}
        {n.is_important && <StatusBadge status="important" label="Important" tone="amber" />}
        {n.pinned_at && <Pin className="size-4 text-primary" aria-label="Pinned" />}
      </div>
      <Link to={`/notices/${n.id}`} className="block space-y-1">
        <h3 className="font-semibold">{n.title}</h3>
        <p className="line-clamp-4 whitespace-pre-wrap text-sm text-muted-foreground">{n.body}</p>
      </Link>
      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <SeenBy notice={n} reads={reads} />
        <Link to={`/notices/${n.id}`} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><MessageSquare className="size-3.5" /> {n.comment_count || 'Comment'}</Link>
      </div>
    </Card>
  )
}

export default function NoticesPage() {
  const list = useAnnouncements()
  const reads = useAnnouncementReads()
  const online = useOnline()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  // Remember what was unread when you arrived, so it stays highlighted after it's marked read.
  const [arrivedUnread, setArrivedUnread] = useState<Set<string> | null>(null)
  const data = list.data ?? []
  if (arrivedUnread === null && list.data) setArrivedUnread(new Set(list.data.filter((a) => !a.read_by_me).map((a) => a.id)))
  useMarkRead(data.filter((a) => !a.read_by_me).map((a) => a.id))

  useEffect(() => {
    if (params.get('new') !== '1') return
    setOpen(true)
    const p = new URLSearchParams(params)
    p.delete('new')
    setParams(p, { replace: true })
  }, [params, setParams])

  const pinned = data.filter((a) => a.pinned_at).sort((a, b) => b.pinned_at!.localeCompare(a.pinned_at!))
  const rest = data.filter((a) => !a.pinned_at)
  const card = (n: Announcement) => <NoticeCard key={n.id} n={n} reads={reads.data ?? []} wasUnread={Boolean(arrivedUnread?.has(n.id))} />

  return (
    <>
      <PageHeader
        title="Notice board"
        description="House news, rules and anything everyone should see."
        actions={
          <>
            {data.some((a) => !a.read_by_me) && <Button variant="outline" disabled={!online} onClick={() => rpc('mark_announcements_read', { p_household: data[0].household_id }).then(() => list.refetch())}><CheckCheck /> Mark all read</Button>}
            <Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Post notice</Button>
          </>
        }
      />
      {list.isLoading ? (
        <LoadingState rows={4} />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : data.length === 0 ? (
        <EmptyState icon={Megaphone} title="Nothing on the board yet" description="Post house rules, the Wi-Fi password, a water-cut warning… and pin the ones that stay relevant." action={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Post notice</Button>} />
      ) : (
        <div className="space-y-6">
          {pinned.length > 0 && <Section title="Pinned"><div className="grid gap-4 lg:grid-cols-2">{pinned.map(card)}</div></Section>}
          {rest.length > 0 && <Section title={pinned.length ? 'Latest' : 'All notices'}><div className="grid gap-4 lg:grid-cols-2">{rest.map(card)}</div></Section>}
        </div>
      )}
      <NoticeForm open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/notices/${id}`)} />
    </>
  )
}
