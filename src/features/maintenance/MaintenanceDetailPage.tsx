import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Activity, Pencil, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Attachments } from '@/components/common/Attachments'
import { KeyValue, Money, StatusBadge } from '@/components/common/display'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { EmptyState, QueryBoundary } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useLookups, useRow, useRows } from '@/hooks/useData'
import { formatDate, formatDateTime } from '@/lib/dates'
import { titleCase } from '@/lib/format'
import { toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { Expense, MaintenanceSummary, MaintenanceUpdate } from '@/lib/types'
import { ExpenseFormDialog } from '../expenses/ExpensesPage'
import { MaintenanceFormDialog, StatusUpdateDialog } from './forms'

export default function MaintenanceDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { can } = useAuth()
  const { adminName, occupantName } = useLookups()
  const [dialog, setDialog] = useState<null | 'edit' | 'status' | 'expense'>(null)
  const req = useRow<MaintenanceSummary>(['maintenance', id], () => supabase.from('v_maintenance_summary').select('*').eq('id', id!).single())
  const updates = useRows<MaintenanceUpdate>(['maintenance', id, 'updates'], () => supabase.from('maintenance_updates').select('*').eq('request_id', id!).order('created_at', { ascending: false }))
  const expenses = useRows<Expense>(['expenses', 'maintenance', id], () => supabase.from('expenses').select('*').eq('maintenance_request_id', id!).order('expense_date', { ascending: false }))

  return (
    <QueryBoundary query={req}>
      {(m) => {
        const canManage = can('maintenance.manage', m.property_id)
        const over = m.cost_estimate && toCents(m.actual_cost) > toCents(m.cost_estimate)
        return (
          <div className="space-y-6">
            <PageHeader title={m.title} back={{ to: '/maintenance', label: 'Maintenance' }} badge={<><StatusBadge status={m.status} /><StatusBadge status={m.priority} /></>}
              description={`${titleCase(m.category)} · ${m.room_name ?? 'Common area'}`}
              actions={canManage && <>
                <Button size="sm" onClick={() => setDialog('status')}><Activity /> Update progress</Button>
                <Button size="sm" variant="outline" onClick={() => setDialog('edit')}><Pencil /> Edit</Button>
              </>} />
            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="p-5 lg:col-span-2">
                <KeyValue className="sm:grid-cols-3" items={[
                  ['Reported', formatDate(m.reported_date)], ['Scheduled', formatDate(m.scheduled_date)], ['Completed', formatDate(m.completed_date)],
                  ['Reported by', m.reported_by_occupant_id ? occupantName(m.reported_by_occupant_id) : 'Administrator'], ['Admin in charge', m.assigned_to ? adminName(m.assigned_to) : 'Unassigned'],
                  ['Contractor', m.contractor_name], ['Item', m.asset_id ? <Link key="a" to={`/inventory/${m.asset_id}`} className="text-primary hover:underline">{m.asset_name}</Link> : null],
                ]} />
                {m.description && <p className="mt-4 whitespace-pre-wrap text-sm text-muted-foreground">{m.description}</p>}
              </Card>
              <Card className="gap-2 p-5">
                <h3 className="text-sm font-semibold">Cost</h3>
                <div className="flex justify-between text-sm"><span className="text-muted-foreground">Estimate</span>{m.cost_estimate ? <Money value={m.cost_estimate} /> : '—'}</div>
                <div className="flex justify-between text-sm"><span className="text-muted-foreground">Actual ({m.expense_count} expense{m.expense_count === 1 ? '' : 's'})</span><Money value={m.actual_cost} className={over ? 'font-semibold text-destructive' : 'font-semibold'} /></div>
                <p className="text-xs text-muted-foreground">Actual cost is the sum of linked expenses, so it is never counted twice in reports.</p>
              </Card>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Section title="Progress history">
                {!updates.data?.length ? <EmptyState title="No updates yet" className="py-6" /> : (
                  <ol className="relative space-y-4 border-l pl-5">
                    {updates.data.map((u) => (
                      <li key={u.id} className="relative">
                        <span className="absolute -left-[25px] top-1.5 size-2.5 rounded-full bg-primary" />
                        <p className="text-sm">{u.status_to && u.status_to !== u.status_from && <StatusBadge status={u.status_to} className="mr-1.5" />}{u.note}</p>
                        <p className="text-xs text-muted-foreground">{formatDateTime(u.created_at)}{u.created_by ? ` · ${adminName(u.created_by)}` : ''}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </Section>
              <Section title="Linked expenses" actions={can('expenses.manage', m.property_id) && <Button size="xs" variant="outline" onClick={() => setDialog('expense')}><Plus /> Add expense</Button>}>
                {!expenses.data?.length ? <EmptyState title="No costs recorded" className="py-6" /> : (
                  <ul className="divide-y rounded-xl border bg-card">
                    {expenses.data.map((e) => (
                      <li key={e.id} className="flex justify-between gap-3 px-3 py-2.5 text-sm">
                        <span className={e.status === 'void' ? 'line-through text-muted-foreground' : ''}>{e.description} <span className="text-xs text-muted-foreground">· {formatDate(e.expense_date)}</span></span>
                        <Money value={e.amount} />
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
            <Card className="p-5"><Attachments propertyId={m.property_id} entityType="maintenance" entityId={m.id} category="photo" canEdit accept="image/*,application/pdf" label="Photos & documents" /></Card>

            <MaintenanceFormDialog open={dialog === 'edit'} onOpenChange={(o) => setDialog(o ? 'edit' : null)} request={m} />
            <StatusUpdateDialog open={dialog === 'status'} onOpenChange={(o) => setDialog(o ? 'status' : null)} request={m} />
            <ExpenseFormDialog open={dialog === 'expense'} onOpenChange={(o) => setDialog(o ? 'expense' : null)}
              defaults={{ maintenance_request_id: m.id, contractor_id: m.contractor_id, asset_id: m.asset_id, description: m.title }} />
          </div>
        )
      }}
    </QueryBoundary>
  )
}
