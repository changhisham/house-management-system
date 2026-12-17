import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { DoorOpen, Plus, Undo2, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { Money, StatCard, StatusBadge } from '@/components/common/display'
import { EmptyState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { MoveInPayment } from '@/lib/types'
import { MOVE_IN_KINDS, paymentName, refundCents, useMoveInPayments } from './api'
import { MoveInForm } from './MoveInForm'

export default function MoveInPage() {
  const payments = useMoveInPayments()
  const online = useOnline()
  const { memberName } = useHousehold()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  const stats = useMemo(() => {
    const rows = payments.data ?? []
    const sum = (list: MoveInPayment[]) => list.reduce((a, p) => a + toCents(p.amount), 0)
    // Per person: what they paid, what they still get back, and what they already got back.
    const byPerson = new Map<string, { paid: number; back: number; got: number }>()
    for (const p of rows) {
      const k = p.paid_by ?? ''
      const e = byPerson.get(k) ?? { paid: 0, back: 0, got: 0 }
      e.paid += toCents(p.amount)
      if (p.refunded_on) e.got += refundCents(p)
      else e.back += refundCents(p)
      byPerson.set(k, e)
    }
    return { total: sum(rows), back: rows.filter((p) => !p.refunded_on).reduce((a, p) => a + refundCents(p), 0), byPerson: [...byPerson.entries()].sort((a, b) => b[1].paid - a[1].paid) }
  }, [payments.data])

  const columns: Column<MoveInPayment>[] = [
    {
      key: 'what', header: 'Paid for', primary: true, value: (p) => `${paymentName(p)} ${p.notes ?? ''}`,
      cell: (p) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{paymentName(p)}</p>
          <p className="truncate text-xs text-muted-foreground">{[p.title ? MOVE_IN_KINDS[p.kind] : null, p.paid_by ? `Paid by ${memberName(p.paid_by)}` : null, p.notes].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { key: 'date', header: 'Paid on', mobileHidden: true, value: (p) => p.paid_on ?? '', cell: (p) => formatDate(p.paid_on) },
    {
      key: 'refund', header: 'Refund', value: (p) => (p.refundable ? (p.refunded_on ? 2 : 1) : 0),
      cell: (p) => (!p.refundable ? <span className="text-muted-foreground">—</span> : p.refunded_on ? <StatusBadge status="refunded" label={`Refunded ${formatDate(p.refunded_on, 'd MMM yy')}`} tone="green" /> : <StatusBadge status="held" label={`Get back RM ${(refundCents(p) / 100).toFixed(2)}`} tone="amber" />),
    },
    { key: 'amount', header: 'Amount', align: 'right', value: (p) => toCents(p.amount), cell: (p) => <Money value={p.amount} /> },
  ]

  const add = <Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Record payment</Button>
  return (
    <>
      <PageHeader title="Move-in payments" description="What the house paid to get in: booking, deposits, advance rental and so on." actions={add} />
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <StatCard label="Paid to move in" value={<Money cents={stats.total} />} hint={`${payments.data?.length ?? 0} payments recorded`} icon={Wallet} />
        <StatCard label="To get back" value={<Money cents={stats.back} />} hint="Refundable and not refunded yet" icon={Undo2} tone="amber" />
      </div>
      {stats.byPerson.length > 0 && (
        <div className="mb-6 overflow-hidden rounded-xl border">
          <h2 className="border-b bg-muted/30 px-4 py-2.5 text-sm font-semibold">By housemate</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">Who paid</th>
                <th className="px-2 py-2 text-right font-medium">Paid</th>
                <th className="px-2 py-2 text-right font-medium">To get back</th>
                <th className="px-4 py-2 text-right font-medium">Got back</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {stats.byPerson.map(([id, e]) => (
                <tr key={id || 'none'}>
                  <td className="px-4 py-2.5 font-medium">{id ? memberName(id) : 'Not noted'}</td>
                  <td className="px-2 py-2.5 text-right"><Money cents={e.paid} /></td>
                  <td className="px-2 py-2.5 text-right"><Money cents={e.back} muted={e.back === 0} /></td>
                  <td className="px-4 py-2.5 text-right"><Money cents={e.got} muted={e.got === 0} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DataTable
        data={payments.data}
        isLoading={payments.isLoading}
        error={payments.error}
        onRetry={() => payments.refetch()}
        columns={columns}
        rowKey={(p) => p.id}
        onRowClick={(p) => navigate(`/movein/${p.id}`)}
        searchPlaceholder="Search payments…"
        empty={<EmptyState icon={DoorOpen} title="Nothing recorded yet" description="Note down what you paid when you moved in (booking, deposit, advance rental, security deposit) so you know what to get back when you leave." action={add} />}
      />
      <MoveInForm open={open} onOpenChange={setOpen} onCreated={(id) => navigate(`/movein/${id}`)} />
    </>
  )
}
