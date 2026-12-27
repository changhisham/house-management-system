import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Hammer, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { Money, StatusBadge } from '@/components/common/display'
import { EmptyState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, formatDateTime } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { MaintenanceIssue } from '@/lib/types'
import { priorityLabel } from '@/features/chores/api'
import { ISSUE_CATEGORIES, ISSUE_STATUS_LABEL, ISSUE_STATUS_TONE, RESPONSIBILITY, isIssueOpen, useIssues } from '@/features/house/api'
import { IssueForm } from './IssueForm'

export function IssueIcon({ issue, className = 'size-5' }: { issue: Pick<MaintenanceIssue, 'category'>; className?: string }) {
  const meta = ISSUE_CATEGORIES[issue.category] ?? ISSUE_CATEGORIES.other
  const Icon = meta.icon
  return (
    <span className={`inline-flex ${className} shrink-0 items-center justify-center text-muted-foreground`} title={meta.label} aria-hidden="true">
      <Icon className="size-4.5" />
    </span>
  )
}

export function IssueStatusBadge({ issue }: { issue: Pick<MaintenanceIssue, 'status'> }) {
  return <StatusBadge status={issue.status} label={ISSUE_STATUS_LABEL[issue.status]} tone={ISSUE_STATUS_TONE[issue.status]} />
}

export default function MaintenancePage() {
  const issues = useIssues()
  const online = useOnline()
  const navigate = useNavigate()
  const { memberName } = useHousehold()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (params.get('new') !== '1') return
    setOpen(true)
    const p = new URLSearchParams(params)
    p.delete('new')
    setParams(p, { replace: true })
  }, [params, setParams])

  const stats = useMemo(() => {
    const rows = issues.data ?? []
    const open = rows.filter(isIssueOpen)
    const year = String(new Date().getFullYear())
    const upcoming = open.filter((i) => i.scheduled_for && new Date(i.scheduled_for) >= new Date()).sort((a, b) => a.scheduled_for!.localeCompare(b.scheduled_for!))
    return {
      next: upcoming[0],
      spentCents: rows.filter((i) => i.responsibility === 'household' && i.actual_cost !== null && (i.resolved_at ?? i.updated_at).startsWith(year)).reduce((a, i) => a + toCents(i.actual_cost!), 0),
    }
  }, [issues.data])

  const columns: Column<MaintenanceIssue>[] = [
    {
      key: 'title', header: 'Repair', primary: true, value: (i) => `${i.title} ${i.location ?? ''} ${i.contractor_name ?? ''}`,
      cell: (i) => (
        <div className="flex items-center gap-2.5">
          <IssueIcon issue={i} />
          <div className="min-w-0">
            <p className="truncate font-medium">{i.title}</p>
            <p className="truncate text-xs text-muted-foreground">{i.location ?? ISSUE_CATEGORIES[i.category].label}</p>
          </div>
        </div>
      ),
    },
    { key: 'status', header: 'Status', mobileHidden: true, value: (i) => i.status, cell: (i) => <IssueStatusBadge issue={i} /> },
    { key: 'priority', header: 'Priority', mobileHidden: true, value: (i) => ['low', 'medium', 'high', 'urgent'].indexOf(i.priority), cell: (i) => <span className={i.priority === 'urgent' ? 'font-medium text-destructive' : i.priority === 'high' ? 'text-warning' : 'text-muted-foreground'}>{priorityLabel(i.priority)}</span> },
    { key: 'who', header: 'Who pays', mobileHidden: true, value: (i) => i.responsibility, cell: (i) => RESPONSIBILITY[i.responsibility].short },
    { key: 'lead', header: 'Following up', mobileHidden: true, value: (i) => memberName(i.assigned_member_id), cell: (i) => (i.assigned_member_id ? memberName(i.assigned_member_id) : <span className="text-muted-foreground">—</span>) },
    { key: 'when', header: 'Visit', value: (i) => i.scheduled_for ?? '', cell: (i) => (i.scheduled_for ? <span className="whitespace-nowrap">{formatDateTime(i.scheduled_for)}</span> : <span className="text-muted-foreground">—</span>) },
    { key: 'cost', header: 'Cost', align: 'right', value: (i) => toCents(i.actual_cost ?? i.estimated_cost ?? 0), cell: (i) => (i.actual_cost !== null ? <Money value={i.actual_cost} /> : i.estimated_cost !== null ? <span className="text-muted-foreground">~<Money value={i.estimated_cost} /></span> : <span className="text-muted-foreground">—</span>) },
    { key: 'reported', header: 'Reported', mobileHidden: true, value: (i) => i.created_at, cell: (i) => formatDate(i.created_at) },
  ]

  return (
    <>
      <PageHeader title="Maintenance" description="Things that need fixing, who’s on it, and who pays." actions={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Report repair</Button>} />
      {stats.next && (
        <Link to={`/maintenance/${stats.next.id}`} className="mb-7 flex items-center gap-5 rounded-xl bg-accent px-5 py-4 text-accent-foreground transition-colors hover:bg-accent/70">
          <span className="shrink-0 text-center leading-none">
            <span className="title tabular block text-2xl">{formatDate(stats.next.scheduled_for, 'd')}</span>
            <span className="mt-1 block text-xs">{formatDate(stats.next.scheduled_for, 'MMM')}</span>
          </span>
          <span className="min-w-0">
            <span className="block text-sm">Next visit, {formatDateTime(stats.next.scheduled_for)}</span>
            <span className="block truncate font-semibold">{stats.next.title}{stats.next.contractor_name ? ` with ${stats.next.contractor_name}` : ''}</span>
          </span>
        </Link>
      )}
      <DataTable
        data={issues.data}
        isLoading={issues.isLoading}
        error={issues.error}
        onRetry={() => issues.refetch()}
        columns={columns}
        rowKey={(i) => i.id}
        onRowClick={(i) => navigate(`/maintenance/${i.id}`)}
        searchPlaceholder="Search repairs"
        initialSort={{ key: 'reported', dir: 'desc' }}
        rowClassName={(i) => (isIssueOpen(i) ? undefined : 'text-muted-foreground')}
        groupBy={{ label: (i) => ISSUE_STATUS_LABEL[i.status], order: Object.values(ISSUE_STATUS_LABEL) }}
        footer={() => stats.spentCents > 0 && <span className="text-muted-foreground">Repairs the house paid for this year: <Money cents={stats.spentCents} className="font-medium text-foreground" /></span>}
        filters={[
          { key: 'state', label: 'Open & closed', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Fixed / cancelled' }], value: (i) => (isIssueOpen(i) ? 'open' : 'closed') },
          { key: 'who', label: 'Who pays', options: Object.entries(RESPONSIBILITY).map(([value, r]) => ({ value, label: r.short })), value: (i) => i.responsibility },
          { key: 'cat', label: 'Types', options: Object.entries(ISSUE_CATEGORIES).map(([value, c]) => ({ value, label: c.label })), value: (i) => i.category },
        ]}
        empty={<EmptyState icon={Hammer} title="Nothing broken" description="Report leaks, broken appliances, aircon problems or pests here, and track them until they’re fixed." action={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Report repair</Button>} />}
      />
      <IssueForm open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/maintenance/${id}`)} />
    </>
  )
}
