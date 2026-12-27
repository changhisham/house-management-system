import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, Calculator, CheckCircle2, GitMerge, HandCoins, Info, Loader2, Plus, Scale, Sparkles, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { MemberAvatar, Money, NetMoney, StatusBadge } from '@/components/common/display'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { suggestSettlements } from '@/lib/finance/settle'
import { formatMoney, toCents } from '@/lib/money'
import type { Obligation, Transfer } from '@/lib/types'
import {
  methodLabel, sourceLabel, sourcePath, useAdjustments, useFinanceRpc, useMemberBalances, useObligations, usePairBalances, useTransfers,
} from '@/features/finance/api'
import { TransferDialog, type TransferPreset } from '@/features/finance/TransferDialog'
import { WhatsAppGroupReminder, WhatsAppReminder } from '@/features/reminders/WhatsAppReminder'
import { AdjustmentDialog } from './AdjustmentDialog'

export default function BalancesPage() {
  const { me, members, allMembers, member, memberName } = useHousehold()
  const online = useOnline()
  const [params, setParams] = useSearchParams()
  const balances = useMemberBalances()
  const pairs = usePairBalances()
  const open = useObligations({ openOnly: true })
  const transfers = useTransfers()
  const [repay, setRepay] = useState<TransferPreset | undefined>()
  const [breakdown, setBreakdown] = useState<string | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const [simplifyOpen, setSimplifyOpen] = useState(false)
  const netOff = useFinanceRpc<Record<string, unknown>, string>('net_off_pair', (r) => `Netted off ${formatMoney(toCents(r))} in both directions`)
  const simplify = useFinanceRpc('simplify_debts', 'Debts simplified — fewer repayments needed now')

  useEffect(() => {
    if (params.get('pay') === '1') {
      setRepay({})
      params.delete('pay')
      setParams(params, { replace: true })
    }
  }, [params, setParams])

  const mine = balances.data?.find((b) => b.member_id === me?.id)
  const myNet = mine ? toCents(mine.net) : 0

  // Suggestions use gross outstanding (what can actually be settled now).
  const suggestions = useMemo(() => {
    const nets = (balances.data ?? []).map((b) => ({ memberId: b.member_id, cents: toCents(b.gross_owed_to_member) - toCents(b.gross_member_owes) }))
    try {
      return suggestSettlements(nets)
    } catch {
      return []
    }
  }, [balances.data])
  const openPairs = useMemo(() => new Set((open.data ?? []).map((o) => `${o.debtor_member_id}>${o.creditor_member_id}`)), [open.data])
  const canSimplify = suggestions.length > 0 && suggestions.length < openPairs.size
  const credits = (transfers.data ?? []).filter((t) => toCents(t.unallocated) > 0)

  const grossOwed = (from: string, to: string) => (open.data ?? []).filter((o) => o.debtor_member_id === from && o.creditor_member_id === to).reduce((a, o) => a + toCents(o.outstanding), 0)

  if (balances.error) return <ErrorState error={balances.error} onRetry={() => balances.refetch()} />

  return (
    <>
      <PageHeader
        title="Balances & Settle up"
        description="Updated the moment anyone records a bill, expense, rent or repayment. No month-end settling needed."
        actions={
          <>
            <Button variant="outline" onClick={() => setAdjusting(true)} disabled={!online}>
              <Scale /> Adjustment
            </Button>
            <Button onClick={() => setRepay({})} disabled={!online}>
              <HandCoins /> Record repayment
            </Button>
          </>
        }
      />

      {/* Your position */}
      <Card className="glow-teal mb-6 gap-0 overflow-hidden p-0">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Your balance</p>
            {balances.isLoading ? (
              <Loader2 className="mt-2 size-6 animate-spin text-muted-foreground" />
            ) : myNet === 0 ? (
              <p className="mt-1 flex items-center gap-2 text-2xl font-semibold"><CheckCircle2 className="size-6 text-success" /> You’re all square</p>
            ) : (
              <p className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
                {myNet > 0 ? 'You’re owed ' : 'You owe '}
                <Money cents={Math.abs(myNet)} className={myNet > 0 ? 'text-success' : 'text-warning'} />
              </p>
            )}
            {mine && (
              <p className="mt-1 text-sm text-muted-foreground">
                Owed to you <Money value={mine.owed_to_member} /> · you owe <Money value={mine.member_owes} />
              </p>
            )}
          </div>
          {me && (
            <Button variant="outline" onClick={() => setBreakdown(me.id)}>
              <Calculator /> How is this calculated?
            </Button>
          )}
        </div>
      </Card>

      {/* Everyone */}
      <Section title="Everyone" description="Positive means the house owes them; negative means they owe.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {balances.isLoading
            ? Array.from({ length: 3 }).map((_, i) => <Card key={i} className="h-24 animate-pulse" />)
            : allMembers
                .filter((m) => m.status === 'active' || toCents(balances.data?.find((b) => b.member_id === m.id)?.net ?? 0) !== 0)
                .map((m) => {
                  const b = balances.data?.find((x) => x.member_id === m.id)
                  const n = b ? toCents(b.net) : 0
                  return (
                    <button key={m.id} type="button" onClick={() => setBreakdown(m.id)} className="text-left">
                      <Card className="gap-2 p-4 transition-colors hover:border-primary/40">
                        <div className="flex items-center gap-2.5">
                          <MemberAvatar name={memberName(m.id)} color={m.color} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{memberName(m.id)}{m.id === me?.id && ' (you)'}</p>
                            <p className="text-xs text-muted-foreground">Paid for the house: <Money value={b?.paid_for_household ?? 0} /></p>
                          </div>
                        </div>
                        <div className="flex items-end justify-between">
                          <span className="text-xs text-muted-foreground">{n > 0 ? 'Is owed' : n < 0 ? 'Owes' : 'Square'}</span>
                          <NetMoney cents={n} className="text-xl font-semibold" />
                        </div>
                      </Card>
                    </button>
                  )
                })}
        </div>
      </Section>

      <div className="mt-8 grid gap-8 lg:grid-cols-2">
        {/* Who owes whom */}
        <Section
          title="Who owes whom"
          description="Net between each pair, after everything recorded so far."
          actions={<WhatsAppGroupReminder title="HomeBase reminder: who owes whom" lines={(pairs.data ?? []).map((p) => `${memberName(p.debtor_member_id)} owes ${memberName(p.creditor_member_id)} ${formatMoney(toCents(p.amount))}`)} />}
        >
          {pairs.isLoading ? (
            <LoadingState rows={3} />
          ) : (pairs.data ?? []).length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Everyone is square" description="Nobody owes anybody anything right now." />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {pairs.data!.map((p) => {
                const forward = grossOwed(p.debtor_member_id, p.creditor_member_id)
                const backward = grossOwed(p.creditor_member_id, p.debtor_member_id)
                return (
                  <li key={`${p.debtor_member_id}${p.creditor_member_id}`} className="flex flex-wrap items-center gap-3 px-3 py-3">
                    <MemberAvatar name={memberName(p.debtor_member_id)} color={member(p.debtor_member_id)?.color} size="sm" />
                    <p className="min-w-0 flex-1 text-sm">
                      <span className="font-medium">{memberName(p.debtor_member_id)}</span> owes <span className="font-medium">{memberName(p.creditor_member_id)}</span>
                      {forward > 0 && backward > 0 && <span className="block text-xs text-muted-foreground">Debts go both ways — net them off to tidy up.</span>}
                    </p>
                    <Money value={p.amount} className="font-semibold" />
                    <div className="flex flex-wrap gap-1.5">
                      <WhatsAppReminder memberId={p.debtor_member_id} text={`you owe ${memberName(p.creditor_member_id)} ${formatMoney(toCents(p.amount))}.`} />
                      {forward > 0 && backward > 0 && (
                        <Button size="sm" variant="ghost" disabled={!online || netOff.isPending} onClick={() => netOff.mutate({ p_household: p.household_id, p_a: p.debtor_member_id, p_b: p.creditor_member_id })}>
                          <GitMerge /> Net off
                        </Button>
                      )}
                      {forward > 0 && (
                        <Button size="sm" variant="outline" disabled={!online} onClick={() => setRepay({ from: p.debtor_member_id, to: p.creditor_member_id, amountCents: Math.min(forward, toCents(p.amount)) })}>
                          Repay
                        </Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Section>

        {/* Suggestions */}
        <Section title="Fewest repayments (optional)" description="A suggestion to settle everyone with as few transfers as possible.">
          {suggestions.length === 0 ? (
            <EmptyState icon={Sparkles} title="Nothing to settle" className="py-8" />
          ) : (
            <Card className="gap-3 p-4">
              <ul className="space-y-2">
                {suggestions.map((s, i) => {
                  const direct = grossOwed(s.from, s.to) >= s.cents
                  return (
                    <li key={i} className="flex items-center gap-2 text-sm">
                      <MemberAvatar name={memberName(s.from)} color={member(s.from)?.color} size="sm" />
                      <span className="font-medium">{memberName(s.from)}</span>
                      <ArrowRight className="size-3.5 text-muted-foreground" />
                      <span className="font-medium">{memberName(s.to)}</span>
                      <Money cents={s.cents} className="ml-auto font-semibold" />
                      {direct && (
                        <Button size="sm" variant="ghost" disabled={!online} onClick={() => setRepay({ from: s.from, to: s.to, amountCents: s.cents })}>
                          Record
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
              {canSimplify && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/8 p-3 text-xs">
                  <span className="flex items-start gap-1.5 text-muted-foreground">
                    <Info className="mt-0.5 size-3.5 shrink-0 text-primary" /> Some of these skip a middle person. Simplify first so the database allows those direct repayments.
                  </span>
                  <Button size="sm" onClick={() => setSimplifyOpen(true)} disabled={!online}>
                    <Sparkles /> Simplify debts
                  </Button>
                </div>
              )}
              {credits.length > 0 && (
                <p className="text-xs text-warning">There is unapplied credit from voided items (see Repayments) — apply it for accurate suggestions.</p>
              )}
            </Card>
          )}
        </Section>
      </div>

      <Tabs defaultValue="open" className="mt-8">
        <TabsList>
          <TabsTrigger value="open">Open items</TabsTrigger>
          <TabsTrigger value="transfers">Repayments</TabsTrigger>
          <TabsTrigger value="adjustments">Adjustments</TabsTrigger>
        </TabsList>
        <TabsContent value="open" className="mt-4">
          <OpenItems obligations={open.data} isLoading={open.isLoading} onPay={(o) => setRepay({ from: o.debtor_member_id, to: o.creditor_member_id, amountCents: toCents(o.outstanding), obligationId: o.id })} />
        </TabsContent>
        <TabsContent value="transfers" className="mt-4">
          <TransferHistory transfers={transfers.data} isLoading={transfers.isLoading} error={transfers.error} />
        </TabsContent>
        <TabsContent value="adjustments" className="mt-4">
          <AdjustmentHistory onNew={() => setAdjusting(true)} />
        </TabsContent>
      </Tabs>

      <TransferDialog open={Boolean(repay)} onOpenChange={(o) => !o && setRepay(undefined)} preset={repay} />
      <AdjustmentDialog open={adjusting} onOpenChange={setAdjusting} />
      <BreakdownDialog memberId={breakdown} onClose={() => setBreakdown(null)} />
      <ConfirmDialog
        open={simplifyOpen}
        onOpenChange={setSimplifyOpen}
        title="Simplify everyone’s debts?"
        description={
          <>
            Everyone’s current items are replaced with {suggestions.length} simplified debt{suggestions.length === 1 ? '' : 's'}. Nobody’s overall balance changes. It’s recorded in history and can be undone from Repayments.
          </>
        }
        confirmLabel="Simplify"
        onConfirm={() => simplify.mutateAsync({ p_household: members[0]?.household_id })}
      />
    </>
  )
}

function OpenItems({ obligations, isLoading, onPay }: { obligations: Obligation[] | undefined; isLoading: boolean; onPay: (o: Obligation) => void }) {
  const { memberName, me, allMembers } = useHousehold()
  const online = useOnline()
  const columns: Column<Obligation>[] = [
    {
      key: 'desc', header: 'Item', primary: true, value: (o) => o.description,
      cell: (o) => {
        const path = sourcePath(o)
        return (
          <div className="min-w-0">
            {path ? <Link to={path} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{o.description}</Link> : <span className="font-medium">{o.description}</span>}
            <p className="text-xs text-muted-foreground">{sourceLabel[o.source_type] ?? o.source_type}</p>
          </div>
        )
      },
    },
    { key: 'who', header: 'Who → whom', value: (o) => `${memberName(o.debtor_member_id)} ${memberName(o.creditor_member_id)}`, cell: (o) => <span className="whitespace-nowrap">{memberName(o.debtor_member_id)} → {memberName(o.creditor_member_id)}</span> },
    { key: 'due', header: 'Due', value: (o) => o.due_date ?? '', cell: (o) => formatDate(o.due_date) },
    { key: 'amount', header: 'Share', align: 'right', value: (o) => toCents(o.amount), cell: (o) => <Money value={o.amount} /> },
    { key: 'out', header: 'Outstanding', align: 'right', value: (o) => toCents(o.outstanding), cell: (o) => <Money value={o.outstanding} className="font-medium" /> },
    { key: 'status', header: 'Status', value: (o) => o.status, cell: (o) => <StatusBadge status={o.status} label={o.status === 'open' ? 'Owing' : undefined} />, mobileHidden: true },
    {
      key: 'act', header: '', sortable: false,
      cell: (o) => (me && (me.id === o.debtor_member_id || me.id === o.creditor_member_id || me.role === 'owner') ? <Button size="sm" variant="outline" disabled={!online} onClick={(e) => { e.stopPropagation(); onPay(o) }}>Repay</Button> : null),
    },
  ]
  return (
    <DataTable
      data={obligations}
      isLoading={isLoading}
      columns={columns}
      rowKey={(o) => o.id}
      searchPlaceholder="Search open items…"
      initialSort={{ key: 'due', dir: 'asc' }}
      filters={[
        { key: 'debtor', label: 'Who owes', options: allMembers.map((m) => ({ value: m.id, label: memberName(m.id) })), value: (o) => o.debtor_member_id },
        { key: 'creditor', label: 'Owed to', options: allMembers.map((m) => ({ value: m.id, label: memberName(m.id) })), value: (o) => o.creditor_member_id },
        { key: 'type', label: 'Types', options: Object.entries(sourceLabel).map(([value, label]) => ({ value, label })).concat([{ value: 'simplified', label: 'Simplified' }]), value: (o) => o.source_type },
      ]}
      footer={(rows) => <span className="text-muted-foreground">Outstanding total <Money cents={rows.reduce((a, o) => a + toCents(o.outstanding), 0)} className="font-medium text-foreground" /></span>}
      empty={<EmptyState icon={CheckCircle2} title="No open items" description="Every bill, expense and rent share has been repaid." />}
    />
  )
}

function TransferHistory({ transfers, isLoading, error }: { transfers: Transfer[] | undefined; isLoading: boolean; error: unknown }) {
  const { memberName, me } = useHousehold()
  const online = useOnline()
  const [reversing, setReversing] = useState<Transfer | null>(null)
  const [undoGroup, setUndoGroup] = useState<string | null>(null)
  const reverse = useFinanceRpc('reverse_transfer', 'Repayment reversed — the debts are open again')
  const apply = useFinanceRpc<Record<string, unknown>, string>('apply_transfer_credit', (r) => `Applied ${formatMoney(toCents(r))} of credit`)
  const undo = useFinanceRpc('undo_simplification', 'Simplification undone')
  const canAct = (t: Transfer) => me && (me.id === t.from_member_id || me.id === t.to_member_id || me.role === 'owner')

  const columns: Column<Transfer>[] = [
    { key: 'date', header: 'Date', value: (t) => t.transferred_on, cell: (t) => formatDate(t.transferred_on) },
    {
      key: 'who', header: 'From → to', primary: true, value: (t) => `${memberName(t.from_member_id)} ${memberName(t.to_member_id)}`,
      cell: (t) => (
        <span className="whitespace-nowrap font-medium">
          {memberName(t.from_member_id)} → {memberName(t.to_member_id)}
          {t.note && <span className="block text-xs font-normal text-muted-foreground">{t.note}</span>}
        </span>
      ),
    },
    { key: 'method', header: 'Method', value: (t) => methodLabel(t.method), cell: (t) => <span>{methodLabel(t.method)}{t.reference ? <span className="block text-xs text-muted-foreground">{t.reference}</span> : null}</span> },
    { key: 'amount', header: 'Amount', align: 'right', value: (t) => toCents(t.amount), cell: (t) => <Money value={t.amount} className="font-medium" /> },
    {
      key: 'state', header: 'Status', value: (t) => (t.reversed_at ? 'reversed' : toCents(t.unallocated) > 0 ? 'credit' : 'applied'),
      cell: (t) => (t.reversed_at ? <StatusBadge status="reversed" /> : toCents(t.unallocated) > 0 ? <StatusBadge status="partial" label={`${formatMoney(toCents(t.unallocated))} credit`} /> : <StatusBadge status="settled" label="Applied" />),
    },
    {
      key: 'act', header: '', sortable: false,
      cell: (t) =>
        t.reversed_at || !canAct(t) ? null : (
          <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            {toCents(t.unallocated) > 0 && (
              <Button size="sm" variant="outline" disabled={!online || apply.isPending} onClick={() => apply.mutate({ p_transfer: t.id })}>Apply credit</Button>
            )}
            {t.method === 'offset' && t.note === 'Debts simplified' ? (
              <Button size="sm" variant="ghost" disabled={!online} onClick={() => setUndoGroup(t.offset_group)}><Undo2 /> Undo</Button>
            ) : (
              <Button size="sm" variant="ghost" disabled={!online} onClick={() => setReversing(t)}><Undo2 /> Reverse</Button>
            )}
          </div>
        ),
    },
  ]
  return (
    <>
      <DataTable
        data={transfers}
        isLoading={isLoading}
        error={error}
        columns={columns}
        rowKey={(t) => t.id}
        searchPlaceholder="Search repayments…"
        initialSort={{ key: 'date', dir: 'desc' }}
        rowClassName={(t) => (t.reversed_at ? 'opacity-55' : undefined)}
        filters={[{ key: 'kind', label: 'Kinds', options: [{ value: 'cash', label: 'Real repayments' }, { value: 'offset', label: 'Net-offs' }], value: (t) => (t.method === 'offset' ? 'offset' : 'cash') }]}
        empty={<EmptyState icon={HandCoins} title="No repayments yet" description="When someone pays a housemate back, record it here." />}
      />
      <ConfirmDialog
        open={Boolean(reversing)}
        onOpenChange={(o) => !o && setReversing(null)}
        title="Reverse this repayment?"
        description={reversing?.offset_group ? 'This was a net-off: both sides will be reversed and the debts re-opened.' : 'Use this if the transfer bounced or was recorded by mistake. The items it paid off will be owed again.'}
        confirmLabel="Reverse"
        destructive
        requireReason
        reasonLabel="Why? (shown to housemates)"
        onConfirm={(reason) => reverse.mutateAsync({ p_transfer: reversing!.id, p_reason: reason })}
      />
      <ConfirmDialog
        open={Boolean(undoGroup)}
        onOpenChange={(o) => !o && setUndoGroup(null)}
        title="Undo debt simplification?"
        description="The original items re-open. Any repayments made against the simplified debts become credit."
        confirmLabel="Undo"
        onConfirm={() => undo.mutateAsync({ p_group: undoGroup })}
      />
    </>
  )
}

function AdjustmentHistory({ onNew }: { onNew: () => void }) {
  const adjustments = useAdjustments()
  const { memberName } = useHousehold()
  const online = useOnline()
  const [reversing, setReversing] = useState<string | null>(null)
  const reverse = useFinanceRpc('reverse_adjustment', 'Adjustment reversed')
  if (adjustments.isLoading) return <LoadingState rows={2} />
  if (!adjustments.data?.length) {
    return <EmptyState icon={Scale} title="No adjustments" description="Use an adjustment to correct a balance with a reason — for example, cash paid outside the app." action={<Button size="sm" variant="outline" onClick={onNew} disabled={!online}><Plus /> New adjustment</Button>} />
  }
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card">
        {adjustments.data.map((a) => (
          <li key={a.id} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm ${a.reversed_at ? 'opacity-55' : ''}`}>
            <div className="min-w-0 flex-1">
              <p><span className="font-medium">{memberName(a.debtor_member_id)}</span> owes <span className="font-medium">{memberName(a.creditor_member_id)}</span> <Money value={a.amount} /></p>
              <p className="text-xs text-muted-foreground">“{a.reason}” · {formatDate(a.adjusted_on)}{a.reversed_at && ` · reversed: ${a.reversal_reason}`}</p>
            </div>
            {a.reversed_at ? <StatusBadge status="reversed" /> : <Button size="sm" variant="ghost" disabled={!online} onClick={() => setReversing(a.id)}><Undo2 /> Reverse</Button>}
          </li>
        ))}
      </ul>
      <ConfirmDialog open={Boolean(reversing)} onOpenChange={(o) => !o && setReversing(null)} title="Reverse adjustment?" confirmLabel="Reverse" destructive requireReason onConfirm={(reason) => reverse.mutateAsync({ p_adjustment: reversing, p_reason: reason })} />
    </>
  )
}

/** Explains a member's balance line by line, straight from the ledger. */
function BreakdownDialog({ memberId, onClose }: { memberId: string | null; onClose: () => void }) {
  const { memberName, allMembers } = useHousehold()
  const all = useObligations()
  const transfers = useTransfers()
  const pairs = usePairBalances()
  if (!memberId) return null
  const others = allMembers.filter((m) => m.id !== memberId)
  const live = (all.data ?? []).filter((o) => !o.reversed_at)
  const liveT = (transfers.data ?? []).filter((t) => !t.reversed_at)

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>How {memberName(memberId)}’s balance is calculated</DialogTitle>
          <DialogDescription>
            For each housemate: shares they owe each other, minus repayments sent. Repayments only move money between you — they are never counted as house spending.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          {others.map((o) => {
            const owesMe = live.filter((x) => x.debtor_member_id === o.id && x.creditor_member_id === memberId)
            const iOwe = live.filter((x) => x.debtor_member_id === memberId && x.creditor_member_id === o.id)
            const sentToMe = liveT.filter((t) => t.from_member_id === o.id && t.to_member_id === memberId)
            const iSent = liveT.filter((t) => t.from_member_id === memberId && t.to_member_id === o.id)
            if (!owesMe.length && !iOwe.length && !sentToMe.length && !iSent.length) return null
            const sum = (xs: Array<{ amount: string | number }>) => xs.reduce((a, x) => a + toCents(x.amount), 0)
            const net = sum(owesMe) - sum(sentToMe) - sum(iOwe) + sum(iSent)
            const pair = pairs.data?.find((p) => (p.debtor_member_id === o.id && p.creditor_member_id === memberId) || (p.debtor_member_id === memberId && p.creditor_member_id === o.id))
            return (
              <div key={o.id} className="rounded-xl border">
                <div className="flex items-center justify-between border-b px-3 py-2">
                  <span className="font-medium">With {memberName(o.id)}</span>
                  <NetMoney cents={net} className="font-semibold" />
                </div>
                <table className="w-full text-sm">
                  <tbody className="divide-y">
                    <Line label={`Shares ${memberName(o.id)} owes ${memberName(memberId)}`} items={owesMe.map((x) => [x.description, x.amount])} cents={sum(owesMe)} />
                    <Line label={`Repaid by ${memberName(o.id)}`} items={sentToMe.map((t) => [`${formatDate(t.transferred_on)} · ${methodLabel(t.method)}`, t.amount])} cents={-sum(sentToMe)} />
                    <Line label={`Shares ${memberName(memberId)} owes ${memberName(o.id)}`} items={iOwe.map((x) => [x.description, x.amount])} cents={-sum(iOwe)} />
                    <Line label={`Repaid by ${memberName(memberId)}`} items={iSent.map((t) => [`${formatDate(t.transferred_on)} · ${methodLabel(t.method)}`, t.amount])} cents={sum(iSent)} />
                  </tbody>
                </table>
                {pair && toCents(pair.amount) !== Math.abs(net) && <p className="px-3 py-2 text-xs text-destructive">Mismatch with server balance — please refresh.</p>}
              </div>
            )
          })}
          {!live.length && !liveT.length && <EmptyState icon={CheckCircle2} title="Nothing recorded yet" className="py-6" />}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Line({ label, items, cents }: { label: string; items: Array<[string, string | number]>; cents: number }) {
  if (!items.length) return null
  return (
    <tr className="align-top">
      <td className="px-3 py-2">
        <p className="font-medium">{label}</p>
        <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
          {items.slice(0, 8).map(([d, a], i) => (
            <li key={i} className="flex justify-between gap-3"><span className="truncate">{d}</span><Money value={a} /></li>
          ))}
          {items.length > 8 && <li>…and {items.length - 8} more</li>}
        </ul>
      </td>
      <td className="w-32 px-3 py-2 text-right"><NetMoney cents={cents} className="font-medium" /></td>
    </tr>
  )
}
