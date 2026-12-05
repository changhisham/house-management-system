import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { Money, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate, todayISO } from '@/lib/dates'
import { exportCSV } from '@/lib/export'
import { options } from '@/lib/format'
import { formatMoney, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { Occupancy, Occupant, OccupantBalanceRow } from '@/lib/types'
import { OccupantFormDialog } from './forms'

type Row = Occupant & { occupancies: Array<Occupancy & { rooms: { name: string } | null }>; balance?: OccupantBalanceRow }

export default function OccupantsPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const canFinance = can('payments.view', propertyId)
  const today = todayISO()

  const occupants = useRows<Row>(['occupants', propertyId, 'list'], () =>
    supabase.from('occupants').select('*, occupancies(*, rooms(name))').eq('property_id', propertyId).order('full_name'))
  const balances = useRows<OccupantBalanceRow>(['balances', propertyId], () => supabase.from('v_occupant_balances').select('*').eq('property_id', propertyId), canFinance)

  const rows = useMemo(() => {
    const byId = new Map((balances.data ?? []).map((b) => [b.occupant_id, b]))
    return (occupants.data ?? []).map((o) => ({ ...o, balance: byId.get(o.id) }))
  }, [occupants.data, balances.data])

  const current = (o: Row) => o.occupancies.find((x) => x.start_date <= today && (!x.end_date || x.end_date >= today)) ?? o.occupancies.find((x) => x.start_date > today)

  const columns: Column<Row>[] = [
    { key: 'name', header: 'Occupant', primary: true, value: (o) => o.full_name, cell: (o) => (
      <div><p className="font-medium">{o.full_name}</p><p className="text-xs text-muted-foreground">{o.phone ?? o.email ?? '—'}</p></div>
    ) },
    { key: 'room', header: 'Room', value: (o) => current(o)?.rooms?.name ?? '', cell: (o) => current(o)?.rooms?.name ?? <span className="text-muted-foreground">—</span> },
    { key: 'since', header: 'Since', value: (o) => current(o)?.start_date ?? '', cell: (o) => formatDate(current(o)?.start_date), mobileHidden: true },
    { key: 'status', header: 'Status', value: (o) => o.status, cell: (o) => <StatusBadge status={o.status} /> },
    ...(canFinance ? [
      { key: 'outstanding', header: 'Outstanding', align: 'right' as const, value: (o: Row) => toCents(o.balance?.outstanding ?? 0), cell: (o: Row) => (
        <span className="text-right">
          <Money value={o.balance?.outstanding ?? 0} muted className={toCents(o.balance?.overdue ?? 0) > 0 ? 'font-medium text-destructive' : ''} />
          {toCents(o.balance?.credit_balance ?? 0) > 0 && <span className="block text-xs text-primary">{formatMoney(toCents(o.balance!.credit_balance))} credit</span>}
        </span>
      ) },
    ] : []),
  ]

  return (
    <div>
      <PageHeader title="Occupants" description="Profiles, room assignments, balances and history." />
      <DataTable
        data={rows}
        isLoading={occupants.isLoading}
        error={occupants.error}
        onRetry={() => occupants.refetch()}
        columns={columns}
        rowKey={(o) => o.id}
        searchPlaceholder="Search name, phone, room…"
        initialSort={{ key: 'name', dir: 'asc' }}
        onRowClick={(o) => navigate(`/occupants/${o.id}`)}
        filters={[{ key: 'status', label: 'Status', value: (o) => o.status, options: options(['active', 'prospective', 'former'] as const) }]}
        toolbar={
          <>
            <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportCSV({
              filename: `occupants-${today}`, title: 'Occupants', rows,
              columns: [
                { header: 'Name', value: (o) => o.full_name }, { header: 'Phone', value: (o) => o.phone }, { header: 'Email', value: (o) => o.email },
                { header: 'Room', value: (o) => current(o)?.rooms?.name }, { header: 'Status', value: (o) => o.status },
                ...(canFinance ? [{ header: 'Outstanding (RM)', value: (o: Row) => String(o.balance?.outstanding ?? '0'), numeric: true }] : []),
              ],
            })}>Export CSV</Button>
            {can('occupants.manage', propertyId) && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Add occupant</Button>}
          </>
        }
        empty={<EmptyState icon={Users} title="No occupants yet" description="Add occupants and assign them to rooms." />}
      />
      <OccupantFormDialog open={open} onOpenChange={setOpen} onCreated={(id) => navigate(`/occupants/${id}`)} />
    </div>
  )
}
