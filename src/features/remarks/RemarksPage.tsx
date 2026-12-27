import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ClipboardCheck, MessageSquare, MessagesSquare, Plus, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageHeader } from '@/components/common/PageHeader'
import { MemberAvatar, StatusBadge } from '@/components/common/display'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { cn } from '@/lib/utils'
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
    <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium" style={{ backgroundColor: `color-mix(in oklch, ${meta.color} 14%, transparent)`, color: meta.color }}>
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
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Tabs value={tab} onValueChange={(v) => setParams(v === 'open' ? {} : { tab: v }, { replace: true })}>
          <TabsList>
            <TabsTrigger value="open">Open{openCount ? ` · ${openCount}` : ''}</TabsTrigger>
            <TabsTrigger value="closed">Resolved</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap gap-1.5 sm:ml-auto" role="group" aria-label="Filter by type">
          {(['all', ...Object.keys(REMARK_KINDS)] as Array<RemarkKind | 'all'>).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={cn('rounded-full border px-2.5 py-1 text-xs font-medium', kind === k ? 'border-primary/50 bg-primary/10 text-primary' : 'text-muted-foreground')}>
              {k === 'all' ? 'All types' : REMARK_KINDS[k].label}
            </button>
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
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id}>
              <Link to={`/remarks/${r.id}`}>
                <Card className="gap-2 p-4 transition-colors hover:border-primary/40">
                  <div className="flex flex-wrap items-center gap-2">
                    <KindBadge kind={r.kind} />
                    <RemarkStatusBadge r={r} />
                    {r.converted_to_type && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">{r.converted_to_type === 'chore' ? <ClipboardCheck className="size-3.5" /> : <Wrench className="size-3.5" />} Became a {r.converted_to_type === 'chore' ? 'chore' : 'repair'}</span>
                    )}
                    <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"><MessageSquare className="size-3.5" /> {r.comment_count}</span>
                  </div>
                  <h3 className="font-semibold">{r.title}</h3>
                  {r.status === 'resolved' && r.resolution ? <p className="line-clamp-2 text-sm text-success">✓ {r.resolution}</p> : r.body && <p className="line-clamp-2 text-sm text-muted-foreground">{r.body}</p>}
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <MemberAvatar name={memberName(r.author_member_id)} color={member(r.author_member_id)?.color} size="sm" />
                    {memberName(r.author_member_id)} · <span title={formatDateTime(r.created_at)}>{formatRelative(r.created_at)}</span>
                  </p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <RemarkForm open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/remarks/${id}`)} />
    </>
  )
}
