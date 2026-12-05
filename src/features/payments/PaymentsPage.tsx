import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CreditCard, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { Money, StatCard, StatusBadge } from '@/components/common/display'
import { PageHeader } from '@/components/common/PageHeader'
import { EmptyState } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useLookups, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { formatDate, startOfMonthISO, todayISO } from '@/lib/dates'
import { exportCSV } from '@/lib/export'
import { options } from '@/lib/format'
import { sumCents, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { PaymentSummary } from '@/lib/types'
import { RecordPaymentDialog } from './dialogs'

export default function PaymentsPage() {
  const { propertyId } = useProperty()
  const { can } = useAuth()
  const { paymentMethods } = useLookups()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(params.get('new') === '1')
  const [occupant] = useState(params.get('occupant'))
  useEffect(() => { if (params.toString()) setParams({}, { replace: true }) }, [params, setParams])

  const payments = useRows<PaymentSummary>(['payments', propertyId, 'list'], () =>
    supabase.from('v_payment_summary').select('*').eq('property_id', propertyId).order('paid_at', { ascending: false }).order('created_at', { ascending: false }))
  const rows = payments.data ?? []
  const monthStart = startOfMonthISO()
  const thisMonth = rows.filter((p) => p.paid_at >= monthStart)

  const columns: Column<PaymentSummary>[] = [
    { key: 'receipt', header: 'Receipt', primary: true, value: (p) => p.receipt_number, cell: (p) => (
      <div><p className="font-medium">{p.receipt_number}</p><p className="text-xs text-muted-foreground">{p.reference ?? '—'}</p></div>) },
    { key: 'occupant', header: 'Occupant', value: (p) => p.occupant_name },
    { key: 'date', header: 'Date', value: (p) => p.paid_at, cell: (p) => formatDate(p.paid_at) },
    { key: 'method', header: 'Method', value: (p) => p.payment_method_name, mobileHidden: true },
    { key: 'kind', header: 'Type', value: (p) => (p.is_reversed ? 'reversed' : p.kind), cell: (p) => <StatusBadge status={p.is_reversed ? 'reversed' : p.kind} /> },
    { key: 'amount', header: 'Amount', align: 'right', value: (p) => toCents(p.amount), cell: (p) => (
      <span><Money value={p.amount} className={toCents(p.amount) < 0 ? 'text-destructive' : 'font-medium'} />
        {toCents(p.credit_total) > 0 && p.kind === 'payment' && <span className="block text-xs text-primary"><Money value={p.credit_total} /> to credit</span>}</span>) },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Payments" description="Money received from occupants. Payments are immutable — use reversals to correct mistakes."
        actions={can('payments.manage', propertyId) && <Button size="sm" onClick={() => setOpen(true)}><Plus /> Record payment</Button>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Collected this month" tone="green" value={<Money cents={sumCents(thisMonth.filter((p) => p.kind !== 'refund').map((p) => toCents(p.amount)))} />} hint="Net of reversals" />
        <StatCard label="Payments this month" tone="teal" value={thisMonth.filter((p) => p.kind === 'payment').length} />
        <StatCard label="Refunds this month" tone="amber" value={<Money cents={-sumCents(thisMonth.filter((p) => p.kind === 'refund').map((p) => toCents(p.amount)))} />} />
        <StatCard label="Reversals this month" tone="red" value={thisMonth.filter((p) => p.kind === 'reversal').length} />
      </div>
      <DataTable data={rows} isLoading={payments.isLoading} error={payments.error} onRetry={() => payments.refetch()} columns={columns} rowKey={(p) => p.id}
        searchPlaceholder="Search receipt, occupant, reference…" initialSort={{ key: 'date', dir: 'desc' }} onRowClick={(p) => navigate(`/payments/${p.id}`)}
        filters={[
          { key: 'kind', label: 'Type', value: (p) => p.kind, options: options(['payment', 'reversal', 'refund'] as const) },
          { key: 'method', label: 'Method', value: (p) => p.payment_method, options: paymentMethods.map((m) => ({ value: m.code, label: m.name })) },
        ]}
        footer={(filtered) => <div className="flex justify-between"><span className="text-muted-foreground">Net total of {filtered.length} records</span><Money cents={sumCents(filtered.map((p) => toCents(p.amount)))} className="font-semibold" /></div>}
        toolbar={<Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportCSV({
          filename: `payments-${todayISO()}`, title: 'Payments', rows,
          columns: [
            { header: 'Receipt', value: (p) => p.receipt_number }, { header: 'Date', value: (p) => p.paid_at }, { header: 'Occupant', value: (p) => p.occupant_name },
            { header: 'Type', value: (p) => p.kind }, { header: 'Method', value: (p) => p.payment_method_name }, { header: 'Reference', value: (p) => p.reference },
            { header: 'Amount', value: (p) => String(p.amount), numeric: true }, { header: 'Reversed', value: (p) => (p.is_reversed ? 'yes' : 'no') },
          ],
        })}>Export CSV</Button>}
        empty={<EmptyState icon={CreditCard} title="No payments yet" description="Record payments received from occupants by cash, bank transfer or DuitNow." />} />
      <RecordPaymentDialog open={open} onOpenChange={setOpen} occupantId={occupant} />
    </div>
  )
}
