import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { CheckCircle2, Pencil, Trash2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Attachments } from '@/components/common/Attachments'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { PageHeader } from '@/components/common/PageHeader'
import { KeyValue, Money, StatusBadge } from '@/components/common/display'
import { ErrorState, PageLoading } from '@/components/common/states'
import { useAuth } from '@/hooks/useAuth'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, todayISO } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { MoveInPayment } from '@/lib/types'
import { useHouseRpc } from '@/features/chores/api'
import { MOVE_IN_KINDS, paymentName, refundCents, useMoveInPayment } from './api'
import { MoveInForm } from './MoveInForm'

export default function MoveInDetailPage() {
  const { id = '' } = useParams()
  const payment = useMoveInPayment(id)
  const navigate = useNavigate()
  const online = useOnline()
  const { session } = useAuth()
  const { householdId, isOwner, memberName } = useHousehold()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const update = useHouseRpc<Record<string, unknown>>('update_move_in_payment')
  const remove = useHouseRpc<{ p_payment: string }>('delete_move_in_payment', 'Payment deleted', () => navigate('/movein', { replace: true }))

  if (payment.isLoading) return <PageLoading />
  if (payment.error || !payment.data) return <ErrorState error={payment.error ?? 'Payment not found'} onRetry={() => payment.refetch()} />
  const p = payment.data

  const setRefunded = (on: string | null) => {
    const m: MoveInPayment = p
    return update.mutateAsync({
      p_payment: m.id, p_kind: m.kind, p_amount: m.amount, p_title: m.title, p_paid_on: m.paid_on, p_paid_by: m.paid_by,
      p_refundable: m.refundable, p_refunded_on: on, p_refund_amount: m.refund_amount, p_notes: m.notes,
    }).then(() => payment.refetch())
  }

  const back = refundCents(p)
  const lost = toCents(p.amount) - back
  return (
    <>
      <PageHeader
        back={{ to: '/movein', label: 'Move-in payments' }}
        title={paymentName(p)}
        badge={!p.refundable ? undefined : p.refunded_on ? <StatusBadge status="refunded" label="Refunded" tone="green" /> : <StatusBadge status="held" label="To get back" tone="amber" />}
        description={[p.title ? MOVE_IN_KINDS[p.kind] : null, p.paid_on ? `Paid ${formatDate(p.paid_on)}` : null].filter(Boolean).join(' · ')}
        actions={<Button variant="outline" onClick={() => setEditing(true)} disabled={!online}><Pencil /> Edit</Button>}
      />
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card className="gap-5 p-5">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-4">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Paid</p>
              <Money value={p.amount} className="text-2xl font-semibold" />
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{p.refunded_on ? 'Got back' : 'To get back'}</p>
              <Money cents={back} className="text-2xl font-semibold" muted={!p.refundable} />
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Not coming back</p>
              <Money cents={lost} className="text-2xl font-semibold" muted={lost === 0} />
            </div>
          </div>
          {!p.refundable && <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">This one isn’t refundable.</p>}
          {p.refundable && p.refunded_on && <p className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/5 p-3 text-sm"><CheckCircle2 className="size-4 text-success" /> Got it back on {formatDate(p.refunded_on)}.</p>}
          <KeyValue items={[['Paid by', p.paid_by ? memberName(p.paid_by) : 'Not noted'], ['Paid on', p.paid_on ? formatDate(p.paid_on) : '—']]} />
          {p.notes && <p className="whitespace-pre-wrap text-sm">{p.notes}</p>}
          <div className="flex flex-wrap gap-2 border-t pt-4">
            {p.refundable && (p.refunded_on
              ? <Button size="sm" variant="ghost" onClick={() => setRefunded(null)} disabled={!online || update.isPending}><Undo2 /> Not refunded yet</Button>
              : <Button size="sm" onClick={() => setRefunded(todayISO())} disabled={!online || update.isPending}><CheckCircle2 /> Got it back today</Button>)}
            {(isOwner || p.created_by === session?.user.id) && <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => setDeleting(true)} disabled={!online}><Trash2 /> Delete</Button>}
          </div>
        </Card>
        <Attachments householdId={householdId} entityType="move_in" entityId={p.id} category="receipt" canEdit={online} label="Receipts" />
      </div>
      <MoveInForm open={editing} onOpenChange={setEditing} payment={p} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this payment?"
        description={`“${paymentName(p)}” and its receipts will be removed. The activity log keeps a note that it existed.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => remove.mutateAsync({ p_payment: p.id })}
      />
    </>
  )
}
