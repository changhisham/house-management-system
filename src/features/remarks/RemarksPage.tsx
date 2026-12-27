import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ClipboardCheck, MessageSquare, MessagesSquare, Plus, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/common/PageHeader'
import { MemberAvatar, StatusBadge } from '@/components/common/display'
import { FilterChip } from '@/components/common/Toggles'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime, formatRelative } from '@/lib/dates'
import type { Remark, RemarkKind } from '@/lib/types'
import { REMARK_KINDS, REMARK_STATUS_LABEL, useRemarks } from '@/features/house/api'
import { RemarkForm } from './RemarkForm'

export function RemarkStatusBadge({ r }: { r: Pick<Remark, 'status'> }) {
  return <StatusBadge status={r.status} label={REMARK_STATUS_LABEL[r.status]} tone={r.status === 'open' ? 'amber' : r.status === 'discussing' ? 'blue' : r.status === 'resolved' ? 'green' : 'gray'} />
}

export function KindBadge({ kind }: { kind: RemarkKind }) {
  const meta = REMARK_KINDS[kind]
  const Icon = meta.icon
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3.5" /> {meta.label}
    </span>
  )
}

export default function RemarksPage() {
  const remarks = useRemarks()
  const online = useOnline()
  const navigate = useNavigate()
  const { memberName, member } = useHousehold()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<RemarkKind | 'all'>('all')
  const tab = params.get('tab') === 'closed' ? 'closed' : params.get('tab') === 'all' ? 'all' : 'open'

  useEffect(() => {
    if (params.get('new') !== '1') return
    setOpen(true)
    const p = new URLSearchParams(params)
    p.delete('new')
    setParams(p, { replace: true })
  }, [params, setParams])

  const rows = useMemo(
    () => (remarks.data ?? []).filter((r) => (tab === 'all' || (tab === 'open' ? r.status === 'open' || r.status === 'discussing' : r.status === 'resolved' || r.status === 'dismissed')) && (kind === 'all' || r.kind === kind)),
    [remarks.data, tab, kind],
  )
  const openCount = (remarks.data ?? []).filter((r) => r.status === 'open' || r.status === 'discussing').length

  return (
    <>
      <PageHeader
        title="Remarks"
        description="Feedback, complaints, suggestions and questions: talked through, then sorted."
        actions={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Raise something</Button>}
      />
      <div className="mb-3 space-y-4">
        <Tabs value={tab} onValueChange={(v) => setParams(v === 'open' ? {} : { tab: v }, { replace: true })}>
          <TabsList>
            <TabsTrigger value="open">Open{openCount ? ` (${openCount})` : ''}</TabsTrigger>
            <TabsTrigger value="closed">Resolved</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by type">
          {(['all', ...Object.keys(REMARK_KINDS)] as Array<RemarkKind | 'all'>).map((k) => (
            <FilterChip key={k} on={kind === k} onClick={() => setKind(k)}>{k === 'all' ? 'All types' : REMARK_KINDS[k].label}</FilterChip>
          ))}
        </div>
      </div>
      {remarks.isLoading ? (
        <LoadingState rows={4} />
      ) : remarks.error ? (
        <ErrorState error={remarks.error} onRetry={() => remarks.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={MessagesSquare}
          title={tab === 'open' ? 'Nothing open' : 'Nothing here yet'}
          description={tab === 'open' ? 'Raise a suggestion, a question or a complaint, and the house can talk it through and agree what to do.' : 'Resolved and dismissed remarks are kept here with what was agreed.'}
          action={tab === 'open' ? <Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Raise something</Button> : undefined}
        />
      ) : (
        <ul className="rows">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to={`/remarks/${r.id}`} className="flex gap-4 rounded-lg px-3 py-4 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40">
                <MemberAvatar name={memberName(r.author_member_id)} color={member(r.author_member_id)?.color} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-4">
                    <h2 className="font-semibold">{r.title}</h2>
                    <RemarkStatusBadge r={r} />
                  </div>
                  {r.status === 'resolved' && r.resolution ? <p className="line-clamp-2 max-w-[72ch] text-sm"><span className="font-medium text-success">Agreed:</span> {r.resolution}</p> : r.body && <p className="line-clamp-2 max-w-[72ch] text-sm text-muted-foreground">{r.body}</p>}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-muted-foreground">
                    <KindBadge kind={r.kind} />
                    <span title={formatDateTime(r.created_at)}>{memberName(r.author_member_id)}, {formatRelative(r.created_at)}</span>
                    <span className="flex items-center gap-1"><MessageSquare className="size-3.5" aria-hidden="true" /> {r.comment_count} {r.comment_count === 1 ? 'reply' : 'replies'}</span>
                    {r.converted_to_type && (
                      <span className="inline-flex items-center gap-1">{r.converted_to_type === 'chore' ? <ClipboardCheck className="size-3.5" /> : <Wrench className="size-3.5" />} Became a {r.converted_to_type === 'chore' ? 'chore' : 'repair'}</span>
                    )}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <RemarkForm open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/remarks/${id}`)} />
    </>
  )
}
