import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { HardHat, Pencil, Phone, Plus, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DataTable, type Column } from '@/components/common/DataTable'
import { Money, StatCard, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate, todayISO } from '@/lib/dates'
import { exportCSV } from '@/lib/export'
import { MAINTENANCE_CATEGORIES, MAINTENANCE_STATUSES, options, PRIORITIES, titleCase } from '@/lib/format'
import { sumCents, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { Contractor, MaintenanceSummary } from '@/lib/types'
import { ContractorFormDialog, MaintenanceFormDialog, useContractors } from './forms'

export default function MaintenancePage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(params.get('new') === '1')
  const [contractor, setContractor] = useState<Contractor | 'new' | null>(null)
  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }) }, [params, setParams])
  const canManage = can('maintenance.manage', propertyId)

  const requests = useRows<MaintenanceSummary>(['maintenance', propertyId, 'summary'], () => supabase.from('v_maintenance_summary').select('*').eq('property_id', propertyId).order('reported_date', { ascending: false }))
  const contractors = useContractors()
  const rows = requests.data ?? []
  const openRows = rows.filter((r) => !['completed', 'cancelled'].includes(r.status))
  const year = todayISO().slice(0, 4)

  const columns: Column<MaintenanceSummary>[] = [
    { key: 'title', header: 'Issue', primary: true, value: (m) => m.title, cell: (m) => (
      <div><p className="font-medium">{m.title}</p><p className="text-xs text-muted-foreground">{titleCase(m.category)} · {m.room_name ?? 'Common area'}{m.asset_name ? ` · ${m.asset_name}` : ''}</p></div>) },
    { key: 'priority', header: 'Priority', value: (m) => PRIORITIES.indexOf(m.priority), cell: (m) => <StatusBadge status={m.priority} /> },
    { key: 'status', header: 'Status', value: (m) => m.status, cell: (m) => <StatusBadge status={m.status} /> },
    { key: 'reported', header: 'Reported', value: (m) => m.reported_date, cell: (m) => formatDate(m.reported_date), mobileHidden: true },
    { key: 'contractor', header: 'Contractor', value: (m) => m.contractor_name ?? '', cell: (m) => m.contractor_name ?? <span className="text-muted-foreground">—</span>, mobileHidden: true },
    { key: 'cost', header: 'Est. / actual', align: 'right', value: (m) => toCents(m.actual_cost), cell: (m) => (
      <span className="text-sm">{m.cost_estimate ? <Money value={m.cost_estimate} muted /> : '—'} / <Money value={m.actual_cost} className="font-medium" /></span>) },
  ]

  const contractorCols: Column<Contractor>[] = [
    { key: 'name', header: 'Contractor', primary: true, value: (c) => `${c.name} ${c.company ?? ''}`, cell: (c) => <div><p className="font-medium">{c.name}</p><p className="text-xs text-muted-foreground">{c.company ?? '—'}</p></div> },
    { key: 'trade', header: 'Trade', value: (c) => c.trade ?? '' },
    { key: 'phone', header: 'Phone', value: (c) => c.phone ?? '', cell: (c) => (c.phone ? <a href={`tel:${c.phone.replace(/\s/g, '')}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-primary hover:underline"><Phone className="size-3" />{c.phone}</a> : '—') },
    { key: 'rating', header: 'Rating', value: (c) => c.rating ?? 0, cell: (c) => (c.rating ? <span className="text-warning">{'★'.repeat(c.rating)}</span> : '—') },
    { key: 'active', header: 'Status', value: (c) => (c.is_active ? 'active' : 'inactive'), cell: (c) => <StatusBadge status={c.is_active ? 'active' : 'inactive'} /> },
    { key: 'edit', header: '', mobileHidden: true, cell: (c) => canManage && <Button size="icon-sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setContractor(c) }} aria-label="Edit"><Pencil /></Button> },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Maintenance" description="Repairs, contractors, progress and costs."
        actions={canManage && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Report issue</Button>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Open requests" value={openRows.length} tone="blue" />
        <StatCard label="Urgent / high" value={openRows.filter((r) => r.priority === 'urgent' || r.priority === 'high').length} tone="red" />
        <StatCard label="Scheduled" value={openRows.filter((r) => r.status === 'scheduled').length} tone="teal" />
        <StatCard label={`Spent in ${year}`} value={<Money cents={sumCents(rows.filter((r) => r.reported_date.startsWith(year)).map((r) => toCents(r.actual_cost)))} />} tone="amber" hint="From linked expenses" />
      </div>
      <Tabs defaultValue="requests">
        <TabsList><TabsTrigger value="requests">Requests</TabsTrigger><TabsTrigger value="contractors">Contractors</TabsTrigger></TabsList>
        <TabsContent value="requests" className="mt-4">
          <DataTable data={rows} isLoading={requests.isLoading} error={requests.error} onRetry={() => requests.refetch()} columns={columns} rowKey={(m) => m.id}
            searchPlaceholder="Search issues…" initialSort={{ key: 'reported', dir: 'desc' }} onRowClick={(m) => navigate(`/maintenance/${m.id}`)}
            filters={[
              { key: 'status', label: 'Status', value: (m) => m.status, options: options(MAINTENANCE_STATUSES) },
              { key: 'priority', label: 'Priority', value: (m) => m.priority, options: options(PRIORITIES) },
              { key: 'category', label: 'Category', value: (m) => m.category, options: options(MAINTENANCE_CATEGORIES) },
            ]}
            toolbar={<Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportCSV({
              filename: `maintenance-${todayISO()}`, title: 'Maintenance', rows,
              columns: [
                { header: 'Issue', value: (m) => m.title }, { header: 'Category', value: (m) => m.category }, { header: 'Room', value: (m) => m.room_name }, { header: 'Priority', value: (m) => m.priority },
                { header: 'Status', value: (m) => m.status }, { header: 'Reported', value: (m) => m.reported_date }, { header: 'Completed', value: (m) => m.completed_date },
                { header: 'Contractor', value: (m) => m.contractor_name }, { header: 'Estimate', value: (m) => (m.cost_estimate ? String(m.cost_estimate) : ''), numeric: true }, { header: 'Actual', value: (m) => String(m.actual_cost), numeric: true },
              ],
            })}>Export CSV</Button>}
            empty={<EmptyState icon={Wrench} title="No maintenance requests" />} />
        </TabsContent>
        <TabsContent value="contractors" className="mt-4">
          <DataTable data={contractors.data} isLoading={contractors.isLoading} error={contractors.error} columns={contractorCols} rowKey={(c) => c.id}
            searchPlaceholder="Search contractors…" initialSort={{ key: 'name', dir: 'asc' }} onRowClick={canManage ? (c) => setContractor(c) : undefined}
            toolbar={canManage && <Button size="sm" onClick={() => setContractor('new')}><Plus /> Add contractor</Button>}
            empty={<EmptyState icon={HardHat} title="No contractors" description="Keep your trusted plumbers, electricians and cleaners here." />} />
        </TabsContent>
      </Tabs>
      <MaintenanceFormDialog open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/maintenance/${id}`)} />
      <ContractorFormDialog open={contractor !== null} onOpenChange={(o) => !o && setContractor(null)} contractor={contractor && contractor !== 'new' ? contractor : undefined} />
    </div>
  )
}
