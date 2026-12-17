import { useMemo, useState } from 'react'
import { DoorOpen, Pencil, Plus, Trash2, Undo2, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { Money, StatCard, StatusBadge } from '@/components/common/display'
import { EmptyState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { MoveInPayment } from '@/lib/types'
import { useHouseRpc } from '@/features/chores/api'
import { MOVE_IN_KINDS, paymentName, useMoveInPayments } from './api'
import { MoveInForm } from './MoveInForm'

export default function MoveInPage() {
  const payments = useMoveInPayments()
  const online = useOnline()
  const { memberName } = useHousehold()
  const [editing, setEditing] = useState<MoveInPayment | undefined>()
  const [open, setOpen] = useState(false)
  const [toDelete, setToDelete] = useState<MoveInPayment | null>(null)
  const remove = useHouseRpc<{ p_payment: string }>('delete_move_in_payment', 'Payment deleted')

  const stats = useMemo(() => {
    const rows = payments.data ?? []
    const sum = (list: MoveInPayment[]) => list.reduce((a, p) => a + toCents(p.amount), 0)
    return { total: sum(rows), back: sum(rows.filter((p) => p.refundable && !p.refunded_on)) }
  }, [payments.data])

  const edit = (p?: MoveInPayment) => { setEditing(p); setOpen(true) }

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
      cell: (p) => (!p.refundable ? <span className="text-muted-foreground">—</span> : p.refunded_on ? <StatusBadge status="refunded" label={`Refunded ${formatDate(p.refunded_on, 'd MMM yy')}`} tone="green" /> : <StatusBadge status="held" label="Get back" tone="amber" />),
    },
    { key: 'amount', header: 'Amount', align: 'right', value: (p) => toCents(p.amount), cell: (p) => <Money value={p.amount} /> },
    {
      key: 'actions', header: '', align: 'right',
      cell: (p) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button size="icon" variant="ghost" className="size-8" aria-label="Edit" disabled={!online} onClick={() => edit(p)}><Pencil /></Button>
          <Button size="icon" variant="ghost" className="size-8" aria-label="Delete" disabled={!online} onClick={() => setToDelete(p)}><Trash2 /></Button>
        </div>
      ),
    },
  ]

  const add = <Button onClick={() => edit()} disabled={!online}><Plus /> Record payment</Button>
  return (
    <>
      <PageHeader title="Move-in payments" description="What the house paid to get in: booking, deposits, advance rental and so on." actions={add} />
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <StatCard label="Paid to move in" value={<Money cents={stats.total} />} hint={`${payments.data?.length ?? 0} payments recorded`} icon={Wallet} />
        <StatCard label="To get back" value={<Money cents={stats.back} />} hint="Refundable and not refunded yet" icon={Undo2} tone="amber" />
      </div>
      <DataTable
        data={payments.data}
        isLoading={payments.isLoading}
        error={payments.error}
        onRetry={() => payments.refetch()}
        columns={columns}
        rowKey={(p) => p.id}
        onRowClick={(p) => edit(p)}
        searchPlaceholder="Search payments…"
        empty={<EmptyState icon={DoorOpen} title="Nothing recorded yet" description="Note down what you paid when you moved in (booking, deposit, advance rental, security deposit) so you know what to get back when you leave." action={add} />}
      />
      <MoveInForm open={open} onOpenChange={setOpen} payment={editing} />
      <ConfirmDialog
        open={Boolean(toDelete)}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="Delete this payment?"
        description={toDelete ? `“${paymentName(toDelete)}” will be removed from the record. The activity log keeps a note that it existed.` : ''}
        confirmLabel="Delete"
        destructive
        onConfirm={() => remove.mutateAsync({ p_payment: toDelete!.id })}
      />
    </>
  )
}
