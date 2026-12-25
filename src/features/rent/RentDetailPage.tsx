import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Ban, Building, Info, Loader2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Attachments } from '@/components/common/Attachments'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { MemberAvatar, Money, StatusBadge } from '@/components/common/display'
import { EmptyState, ErrorState, PageLoading } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { newIdempotencyKey } from '@/hooks/useData'
import { useOnline } from '@/hooks/useOnline'
import { formatDate, formatDateTime, todayISO } from '@/lib/dates'
import { formatMoney, fromCents, isValidMoneyInput, parseMoneyInput, toCents } from '@/lib/money'
import type { RentPayment, RentPeriod } from '@/lib/types'
import { methodLabel, PAYMENT_METHODS, useFinanceRpc, useRentContributions, useRentPayments, useRentPeriod } from '@/features/finance/api'
import { Field, MemberSelect, MoneyInput, OptionSelect, VoidDialog } from '@/features/finance/forms'
import { TransferDialog, type TransferPreset } from '@/features/finance/TransferDialog'
import { WhatsAppReminder } from '@/features/reminders/WhatsAppReminder'
import { RENT_STATUS_LABEL, RentProgress, monthLabel } from './RentPage'

export default function RentDetailPage() {
  const { id = '' } = useParams()
  const period = useRentPeriod(id)
  const contributions = useRentContributions(id)
  const payments = useRentPayments(id)
  const { householdId, member, memberName, me } = useHousehold()
  const online = useOnline()
  const [repay, setRepay] = useState<TransferPreset | undefined>()
  const [paying, setPaying] = useState(false)
  const [voidPeriod, setVoidPeriod] = useState(false)
  const [voidPayment, setVoidPayment] = useState<RentPayment | null>(null)
  const voidP = useFinanceRpc('void_rent_period', 'Rent month voided')
  const voidPay = useFinanceRpc('void_rent_payment', 'Landlord payment voided')

  if (period.isLoading) return <PageLoading />
  if (period.error || !period.data) return <ErrorState error={period.error ?? 'Rent month not found'} onRetry={() => period.refetch()} />
  const p = period.data
  const live = p.status !== 'void'
  const activePayments = (payments.data ?? []).filter((x) => !x.voided_at)

  return (
    <>
      <PageHeader
        back={{ to: '/rent', label: 'Rent' }}
        title={`Rent · ${monthLabel(p.period_month)}`}
        badge={<StatusBadge status={p.status} label={RENT_STATUS_LABEL[p.status]} />}
        description={<>Due {formatDate(p.due_date)} · <Building className="inline size-3.5" /> {memberName(p.collector_member_id)} pays the landlord</>}
        actions={
          live && (
            <>
              <Button onClick={() => setPaying(true)} disabled={!online || toCents(p.landlord_remaining) === 0}>
                <Plus /> Record landlord payment
              </Button>
              <Button variant="outline" onClick={() => setVoidPeriod(true)} disabled={!online}>
                <Ban /> Void month
              </Button>
            </>
          )
        }
      />
      {!live && <div className="mb-5 rounded-xl border bg-muted/40 p-3 text-sm">Voided on {formatDateTime(p.voided_at)} — “{p.void_reason}”.</div>}

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card className="gap-4 p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-muted-foreground">Total rent</p>
                <Money value={p.total_rent} className="text-3xl font-semibold tracking-tight" />
              </div>
              <div className="text-right text-sm">
                <p>Still to collect: <Money value={p.contributions_outstanding} className="font-medium" /></p>
                <p>Still to pay landlord: <Money value={p.landlord_remaining} className="font-medium" /></p>
              </div>
            </div>
            {live && <RentProgress p={p} />}
            <SettlementExplainer p={p} collector={memberName(p.collector_member_id)} />
          </Card>

          <Section title="Contributions" description="Snapshotted when the month was set up. Non-collectors pay their share to the collector.">
            <ul className="divide-y rounded-xl border">
              {(contributions.data ?? [])
                .slice()
                .sort((a, b) => (member(a.member_id)?.sort_order ?? 0) - (member(b.member_id)?.sort_order ?? 0))
                .map((c) => {
                  const out = toCents(c.outstanding)
                  const canPay = live && out > 0 && c.obligation_id && (me?.id === c.member_id || me?.id === p.collector_member_id || me?.role === 'owner')
                  return (
                    <li key={c.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                      <MemberAvatar name={memberName(c.member_id)} color={member(c.member_id)?.color} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{memberName(c.member_id)}</p>
                        <p className="text-xs text-muted-foreground">
                          {c.is_collector ? 'Pays the landlord — their share is covered by that payment' : <>Paid <Money value={c.paid} /> of <Money value={c.amount} /></>}
                        </p>
                      </div>
                      <Money value={c.amount} className="font-medium" />
                      <StatusBadge status={c.is_collector || out === 0 ? 'settled' : toCents(c.paid) > 0 ? 'partial' : 'open'} label={c.is_collector ? 'Collector' : out === 0 ? 'Paid' : toCents(c.paid) > 0 ? `RM ${fromCents(out)} left` : 'Owing'} />
                      {canPay && (
                        <>
                          <WhatsAppReminder memberId={c.member_id} text={`you owe ${memberName(p.collector_member_id)} ${formatMoney(out)} for ${monthLabel(p.period_month)} rent, due ${formatDate(p.due_date)}.`} />
                          <Button size="sm" variant="outline" onClick={() => setRepay({ from: c.member_id, to: p.collector_member_id, amountCents: out, obligationId: c.obligation_id! })}>
                            Record payment
                          </Button>
                        </>
                      )}
                    </li>
                  )
                })}
            </ul>
          </Section>

          <Section title="Payments to the landlord" description="The actual rent paid out. A month is settled only when this reaches the total.">
            {(payments.data ?? []).length === 0 ? (
              <EmptyState icon={Building} title="Landlord not paid yet" className="py-6" action={live && <Button size="sm" onClick={() => setPaying(true)} disabled={!online}><Plus /> Record landlord payment</Button>} />
            ) : (
              <ul className="divide-y rounded-xl border">
                {payments.data!.map((x) => (
                  <li key={x.id} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm ${x.voided_at ? 'opacity-55' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {memberName(x.paid_by_member_id)} paid <Money value={x.amount} />
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(x.paid_on)} · {methodLabel(x.method)}{x.reference ? ` · ${x.reference}` : ''}
                        {x.paid_by_member_id !== p.collector_member_id && !x.voided_at && ' · paid directly, offset against their share'}
                        {x.voided_at && ` · voided: ${x.void_reason}`}
                      </p>
                    </div>
                    {x.voided_at ? <StatusBadge status="void" /> : live && <Button size="sm" variant="ghost" onClick={() => setVoidPayment(x)} disabled={!online}>Void</Button>}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
        <Card className="h-fit gap-0 p-4">
          <Attachments householdId={householdId} entityType="rent_period" entityId={p.id} category="receipt" canEdit={live && online} label="Rent receipts" />
        </Card>
      </div>

      <LandlordPaymentDialog open={paying} onOpenChange={setPaying} period={p} remainingCents={toCents(p.landlord_remaining)} />
      <TransferDialog open={Boolean(repay)} onOpenChange={(o) => !o && setRepay(undefined)} preset={repay} />
      <VoidDialog
        open={voidPeriod}
        onOpenChange={setVoidPeriod}
        what="rent month"
        consequence={activePayments.length ? 'Void its landlord payments first.' : 'All contributions for this month will be cancelled; money already sent to the collector becomes credit under Balances.'}
        onConfirm={(reason) => voidP.mutateAsync({ p_period: p.id, p_reason: reason })}
      />
      <VoidDialog
        open={Boolean(voidPayment)}
        onOpenChange={(o) => !o && setVoidPayment(null)}
        what="landlord payment"
        consequence="It will no longer count towards the rent paid to the landlord."
        onConfirm={(reason) => voidPay.mutateAsync({ p_payment: voidPayment!.id, p_reason: reason })}
      />
    </>
  )
}

function SettlementExplainer({ p, collector }: { p: RentPeriod; collector: string }) {
  const msg: Record<string, string> = {
    open: `Waiting for housemates to send their share to ${collector}.`,
    collecting: `Some shares are in. Once everyone has paid ${collector} and the landlord is paid in full, the month is settled.`,
    collected: `All shares are in. Record the payment to the landlord to settle the month.`,
    landlord_paid: `The landlord is paid, but some housemates still owe ${collector} their share.`,
    settled: 'Everyone has contributed and the landlord is paid in full.',
    void: 'This month was voided.',
  }
  return (
    <p className="flex items-start gap-2 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
      <Info className="mt-0.5 size-4 shrink-0 text-primary" /> {msg[p.status]}
    </p>
  )
}

function LandlordPaymentDialog({ open, onOpenChange, period, remainingCents }: { open: boolean; onOpenChange: (o: boolean) => void; period: RentPeriod; remainingCents: number }) {
  const { members } = useHousehold()
  const [payer, setPayer] = useState(period.collector_member_id)
  const [amount, setAmount] = useState(fromCents(remainingCents))
  const [on, setOn] = useState(todayISO())
  const [method, setMethod] = useState('bank_transfer')
  const [ref, setRef] = useState('')
  const [key, setKey] = useState(newIdempotencyKey)
  const record = useFinanceRpc('record_rent_payment', 'Landlord payment recorded')

  useEffect(() => {
    if (!open) return
    setPayer(period.collector_member_id)
    setAmount(fromCents(remainingCents))
    setOn(todayISO())
    setMethod('bank_transfer')
    setRef('')
    setKey(newIdempotencyKey())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const cents = isValidMoneyInput(amount) ? parseMoneyInput(amount) : 0
  const error = cents <= 0 ? 'Enter an amount' : cents > remainingCents ? `Only RM ${fromCents(remainingCents)} is left to pay the landlord.` : null

  const submit = async () => {
    if (error) return
    await record.mutateAsync({ p_period: period.id, p_paid_by: payer, p_amount: fromCents(cents), p_paid_on: on, p_method: method, p_reference: ref || null, p_idempotency_key: key })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !record.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record landlord payment</DialogTitle>
          <DialogDescription>Rent actually paid to the landlord. This is separate from housemates’ contributions.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Paid by" hint={payer !== period.collector_member_id ? 'Paid directly by a housemate: it’s offset against their own share automatically.' : undefined}>
            <MemberSelect members={members} value={payer} onChange={setPayer} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount" error={amount ? (error ?? undefined) : undefined}>
              <MoneyInput value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Paid on">
              <Input type="date" value={on} max={todayISO()} onChange={(e) => setOn(e.target.value)} />
            </Field>
            <Field label="Method">
              <OptionSelect options={PAYMENT_METHODS} value={method} onChange={setMethod} />
            </Field>
            <Field label="Reference">
              <Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={record.isPending}>Cancel</Button>
          <Button onClick={submit} disabled={record.isPending || Boolean(error)}>
            {record.isPending && <Loader2 className="animate-spin" />} Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
