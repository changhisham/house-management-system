import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format } from 'date-fns'
import { ArrowLeftRight, ArrowRight, CheckCircle2, ClipboardCheck, FileSpreadsheet, Loader2, PieChart, Printer, Receipt, Scale, TrendingUp } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { BreakdownList, ChartCard, MoneyBarChart, SERIES_COLORS } from '@/components/charts/charts'
import { PageHeader, Section } from '@/components/common/PageHeader'
import { MemberAvatar, Money, NetMoney, StatCard } from '@/components/common/display'
import { ErrorState, LoadingState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useRows } from '@/hooks/useData'
import { endOfMonthISO, formatDate, monthsAgoISO, parseDate, startOfMonthISO, todayISO } from '@/lib/dates'
import { friendlyError } from '@/lib/errors'
import { formatMoney, toCents } from '@/lib/money'
import { summarizeChores, summarizeCosts, summarizeMembers, summarizeTransfers, type Range } from '@/lib/reports'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import type { CostLine, MemberCost } from '@/lib/types'
import { methodLabel, useFinanceKey, useMemberBalances, usePairBalances, useTransfers } from '@/features/finance/api'
import { CHORE_CATEGORIES, useChores } from '@/features/chores/api'

const PRESETS = [
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: '3m', label: '3 months' },
  { value: '6m', label: '6 months' },
  { value: '12m', label: '12 months' },
  { value: 'ytd', label: 'This year' },
  { value: 'custom', label: 'Custom' },
] as const
type Preset = (typeof PRESETS)[number]['value']

function rangeFor(p: Preset, from: string | null, to: string | null): Range {
  const now = new Date()
  switch (p) {
    case 'last-month': {
      const d = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      return { start: startOfMonthISO(d), end: endOfMonthISO(d) }
    }
    case '3m': return { start: monthsAgoISO(2), end: endOfMonthISO() }
    case '6m': return { start: monthsAgoISO(5), end: endOfMonthISO() }
    case '12m': return { start: monthsAgoISO(11), end: endOfMonthISO() }
    case 'ytd': return { start: `${now.getFullYear()}-01-01`, end: endOfMonthISO() }
    case 'custom': {
      const s = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : monthsAgoISO(2)
      const e = to && /^\d{4}-\d{2}-\d{2}$/.test(to) && to >= s ? to : endOfMonthISO()
      return { start: s, end: e }
    }
    default: return { start: startOfMonthISO(), end: endOfMonthISO() }
  }
}

const monthShort = (iso: string) => format(parseDate(iso)!, 'MMM yy')

export default function ReportsPage() {
  const { household, members, allMembers, memberName, member } = useHousehold()
  const key = useFinanceKey()
  const [params, setParams] = useSearchParams()
  const preset = (PRESETS.some((p) => p.value === params.get('p')) ? params.get('p') : '6m') as Preset
  const range = rangeFor(preset, params.get('from'), params.get('to'))
  const [exporting, setExporting] = useState(false)

  const costs = useRows<CostLine>([...key, 'report-costs', range.start, range.end], () => supabase.from('v_cost_lines').select('*').eq('household_id', key[1]).gte('spent_on', range.start).lte('spent_on', range.end), Boolean(key[1]))
  const memberCosts = useRows<MemberCost>([...key, 'report-members', range.start, range.end], () => supabase.from('v_member_costs').select('*').eq('household_id', key[1]).gte('spent_on', range.start).lte('spent_on', range.end), Boolean(key[1]))
  const transfers = useTransfers()
  const balances = useMemberBalances()
  const pairs = usePairBalances()
  const chores = useChores()

  const memberIds = useMemo(() => {
    const ids = new Set(members.map((m) => m.id))
    for (const r of memberCosts.data ?? []) ids.add(r.member_id)
    return allMembers.filter((m) => ids.has(m.id)).map((m) => m.id)
  }, [members, allMembers, memberCosts.data])

  const cost = useMemo(() => summarizeCosts(costs.data ?? [], range), [costs.data, range.start, range.end]) // eslint-disable-line react-hooks/exhaustive-deps
  const people = useMemo(() => summarizeMembers(memberCosts.data ?? [], memberIds, range), [memberCosts.data, memberIds, range.start, range.end]) // eslint-disable-line react-hooks/exhaustive-deps
  const repay = useMemo(() => summarizeTransfers(transfers.data ?? [], range), [transfers.data, range.start, range.end]) // eslint-disable-line react-hooks/exhaustive-deps
  const choreStats = useMemo(() => summarizeChores(chores.data ?? [], members.map((m) => m.id), range, todayISO()), [chores.data, members, range.start, range.end]) // eslint-disable-line react-hooks/exhaustive-deps

  const months = cost.byMonth.length
  const monthChart = cost.byMonth.map((m) => ({ label: monthShort(m.month), rent: m.rent, bill: m.bill, expense: m.expense }))
  const monthSeries = [
    { key: 'rent', label: 'Rent', color: SERIES_COLORS[0] },
    { key: 'bill', label: 'Bills', color: SERIES_COLORS[1] },
    { key: 'expense', label: 'Shared expenses', color: SERIES_COLORS[2] },
  ]
  const peopleChart = people.map((p) => ({ label: memberName(p.memberId), share: p.shareCents, paid: p.paidCents }))
  const peopleSeries = [
    { key: 'share', label: 'Share of costs', color: SERIES_COLORS[0] },
    { key: 'paid', label: 'Paid upfront', color: SERIES_COLORS[1] },
  ]
  const repayChart = repay.byMonth.map((m) => ({ label: monthShort(m.month), repaid: m.cents }))
  const openPairs = (pairs.data ?? []).filter((p) => toCents(p.amount) > 0)
  const rangeLabel = preset === 'custom' ? `${formatDate(range.start)} – ${formatDate(range.end)}` : `${PRESETS.find((p) => p.value === preset)!.label} (${formatDate(range.start, 'd MMM yyyy')} – ${formatDate(range.end, 'd MMM yyyy')})`
  const loading = costs.isLoading || memberCosts.isLoading
  const error = costs.error ?? memberCosts.error

  const setPreset = (p: Preset) => setParams(p === 'custom' ? { p, from: range.start, to: range.end } : p === '6m' ? {} : { p }, { replace: true })
  const doExport = async () => {
    setExporting(true)
    try {
      const { exportReportXlsx } = await import('./exportReport')
      await exportReportXlsx({ house: household?.name ?? 'HomeBase', range, rangeLabel, costs: cost, members: people, transfers: repay, chores: choreStats, name: memberName, areaLabel: (c) => CHORE_CATEGORIES[c as keyof typeof CHORE_CATEGORIES]?.label ?? c })
      toast.success('Report downloaded')
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Reports"
        description={`${household?.name ?? 'House'} · ${rangeLabel}`}
        actions={
          <div className="flex gap-2 print:hidden">
            <Button variant="outline" onClick={() => window.print()}><Printer /> Print</Button>
            <Button variant="outline" onClick={doExport} disabled={exporting || loading}>{exporting ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />} Excel</Button>
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex flex-wrap gap-1 rounded-lg border bg-card p-0.5" role="group" aria-label="Period">
          {PRESETS.map((p) => (
            <button key={p.value} type="button" aria-pressed={preset === p.value} onClick={() => setPreset(p.value)} className={cn('rounded-md px-2.5 py-1 text-sm font-medium text-muted-foreground', preset === p.value && 'bg-muted text-foreground')}>
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex items-center gap-2">
            <Input type="date" className="w-40" aria-label="From" value={range.start} onChange={(e) => e.target.value && setParams({ p: 'custom', from: e.target.value, to: range.end }, { replace: true })} />
            <span className="text-sm text-muted-foreground">to</span>
            <Input type="date" className="w-40" aria-label="To" min={range.start} value={range.end} onChange={(e) => e.target.value && setParams({ p: 'custom', from: range.start, to: e.target.value }, { replace: true })} />
          </div>
        )}
      </div>

      {error ? (
        <ErrorState error={error} onRetry={() => { void costs.refetch(); void memberCosts.refetch() }} />
      ) : loading ? (
        <LoadingState rows={6} />
      ) : (
        <div className="space-y-8">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="House spending" value={<Money cents={cost.totalCents} />} hint="Rent + bills + shared expenses" icon={TrendingUp} />
            <StatCard label="Average per month" value={<Money cents={months ? Math.round(cost.totalCents / months) : 0} />} hint={`Over ${months} month${months === 1 ? '' : 's'}`} icon={Receipt} tone="blue" />
            <StatCard label="Repaid between you" value={<Money cents={repay.totalCents} />} hint={`${repay.rows.length} repayment${repay.rows.length === 1 ? '' : 's'}. Not counted as spending.`} icon={ArrowLeftRight} tone="green" />
            <StatCard label="Chores done" value={choreStats.totalDone} hint={choreStats.onTimeRate === null ? 'No due dates in this period' : `${choreStats.onTimeRate}% on time`} icon={ClipboardCheck} tone="teal" />
          </div>

          <Section title="Monthly spending" description="What the house cost each month. Repayments between housemates are never counted here.">
            <ChartCard title="Spending by month" series={monthSeries} data={monthChart} labelKey="label" format={(v) => formatMoney(v)} empty={cost.totalCents === 0}>
              <MoneyBarChart data={monthChart} labelKey="label" series={monthSeries} stacked />
            </ChartCard>
          </Section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Section title="By category" description="Where the money went">
              <Card className="p-4 sm:p-5">
                <BreakdownList items={cost.byCategory.map((c) => ({ label: c.label, value: c.cents, color: c.color, meta: `${c.count} item${c.count === 1 ? '' : 's'}` }))} />
              </Card>
            </Section>
            <Section title="By type">
              <Card className="gap-3 p-4 sm:p-5">
                {(['rent', 'bill', 'expense'] as const).map((k, i) => {
                  const v = cost.byKind[k]
                  const pct = cost.totalCents ? Math.round((v / cost.totalCents) * 100) : 0
                  return (
                    <div key={k} className="space-y-1">
                      <div className="flex justify-between text-sm"><span className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: SERIES_COLORS[i] }} />{k === 'rent' ? 'Rent' : k === 'bill' ? 'Bills & utilities' : 'Shared expenses'}</span><span className="tabular font-medium"><Money cents={v} /> <span className="font-normal text-muted-foreground">({pct}%)</span></span></div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: SERIES_COLORS[i] }} /></div>
                    </div>
                  )
                })}
                <p className="flex items-center gap-1.5 border-t pt-3 text-xs text-muted-foreground"><PieChart className="size-3.5" /> {cost.lines.length} cost{cost.lines.length === 1 ? '' : 's'} in this period</p>
              </Card>
            </Section>
          </div>

          <Section title="Individual contributions" description="Each person’s share of the costs against what they paid upfront to the landlord, providers or shops. The difference is settled through repayments.">
            <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
              <ChartCard title="Share vs paid upfront" series={peopleSeries} data={peopleChart} labelKey="label" format={(v) => formatMoney(v)} empty={cost.totalCents === 0}>
                <MoneyBarChart data={peopleChart} labelKey="label" series={peopleSeries} />
              </ChartCard>
              <Card className="gap-0 overflow-hidden p-0">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr><th className="px-3 py-2 text-left font-medium">Housemate</th><th className="px-3 py-2 text-right font-medium">Share</th><th className="px-3 py-2 text-right font-medium">Paid upfront</th><th className="px-3 py-2 text-right font-medium">Difference</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {people.map((p) => (
                      <tr key={p.memberId}>
                        <td className="px-3 py-2.5"><span className="flex items-center gap-2"><MemberAvatar name={memberName(p.memberId)} color={member(p.memberId)?.color} size="sm" />{memberName(p.memberId)}</span></td>
                        <td className="px-3 py-2.5 text-right"><Money cents={p.shareCents} /></td>
                        <td className="px-3 py-2.5 text-right"><Money cents={p.paidCents} /></td>
                        <td className="px-3 py-2.5 text-right"><NetMoney cents={p.diffCents} /></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t bg-muted/20 font-medium">
                    <tr><td className="px-3 py-2">Total</td><td className="px-3 py-2 text-right"><Money cents={people.reduce((a, p) => a + p.shareCents, 0)} /></td><td className="px-3 py-2 text-right"><Money cents={people.reduce((a, p) => a + p.paidCents, 0)} /></td><td /></tr>
                  </tfoot>
                </table>
                <p className="border-t px-3 py-2 text-xs text-muted-foreground">Green: paid more than their share (others owe them). Amber: paid less. Unpaid bills count towards shares but not yet towards “paid”.</p>
              </Card>
            </div>
          </Section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Section title="Balances right now" description="Who owes whom today, across all time" >
              <Card className="gap-3 p-4 sm:p-5">
                {balances.isLoading ? <LoadingState rows={3} /> : (
                  <ul className="space-y-2">
                    {(balances.data ?? []).filter((b) => b.status === 'active' || toCents(b.net) !== 0).map((b) => (
                      <li key={b.member_id} className="flex items-center gap-2.5 text-sm">
                        <MemberAvatar name={memberName(b.member_id)} color={member(b.member_id)?.color} size="sm" />
                        <span className="flex-1">{memberName(b.member_id)}</span>
                        <NetMoney cents={toCents(b.net)} className="font-semibold" />
                      </li>
                    ))}
                  </ul>
                )}
                <div className="border-t pt-3">
                  {openPairs.length === 0 ? <p className="flex items-center gap-1.5 text-sm text-success"><CheckCircle2 className="size-4" /> Everyone is square.</p> : (
                    <ul className="space-y-1 text-sm">
                      {openPairs.map((p) => <li key={`${p.debtor_member_id}-${p.creditor_member_id}`} className="flex justify-between"><span>{memberName(p.debtor_member_id)} owes {memberName(p.creditor_member_id)}</span><Money value={p.amount} className="font-medium" /></li>)}
                    </ul>
                  )}
                </div>
                <Button size="sm" variant="ghost" className="self-start print:hidden" asChild><Link to="/balances"><Scale /> Settle up <ArrowRight /></Link></Button>
              </Card>
            </Section>
            <Section title="Settlement history" description="Money handed between housemates in this period">
              <ChartCard title="Repayments by month" series={[{ key: 'repaid', label: 'Repaid', color: SERIES_COLORS[3] }]} data={repayChart} labelKey="label" format={(v) => formatMoney(v)} empty={repay.totalCents === 0}>
                <MoneyBarChart data={repayChart} labelKey="label" series={[{ key: 'repaid', label: 'Repaid', color: SERIES_COLORS[3] }]} />
              </ChartCard>
            </Section>
          </div>

          {repay.rows.length > 0 && (
            <Card className="gap-0 overflow-hidden p-0">
              <div className="grid gap-4 p-4 sm:grid-cols-[240px_1fr]">
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Totals by direction</h3>
                  <ul className="space-y-1.5 text-sm">
                    {repay.byPair.map((p) => <li key={`${p.from}>${p.to}`} className="flex justify-between gap-2"><span className="truncate">{memberName(p.from)} → {memberName(p.to)}</span><Money cents={p.cents} className="font-medium" /></li>)}
                  </ul>
                </div>
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-card text-xs text-muted-foreground"><tr><th className="py-1.5 text-left font-medium">Date</th><th className="py-1.5 text-left font-medium">From → to</th><th className="hidden py-1.5 text-left font-medium sm:table-cell">How</th><th className="py-1.5 text-right font-medium">Amount</th></tr></thead>
                    <tbody className="divide-y">
                      {repay.rows.map((t) => (
                        <tr key={t.id}><td className="py-1.5 whitespace-nowrap">{formatDate(t.transferred_on, 'd MMM yy')}</td><td className="py-1.5">{memberName(t.from_member_id)} → {memberName(t.to_member_id)}</td><td className="hidden py-1.5 text-muted-foreground sm:table-cell">{methodLabel(t.method)}</td><td className="py-1.5 text-right"><Money value={t.amount} /></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </Card>
          )}

          <Section title="Chore completion" description="Who did what in this period. “Covered” means doing someone else’s rotation turn.">
            <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
              <Card className="gap-0 overflow-hidden p-0">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr><th className="px-3 py-2 text-left font-medium">Housemate</th><th className="px-3 py-2 text-right font-medium">Done</th><th className="px-3 py-2 text-right font-medium">On time</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Covered</th><th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Skipped</th><th className="px-3 py-2 text-right font-medium">Overdue now</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {choreStats.members.map((m) => {
                      const due = m.onTime + m.late
                      return (
                        <tr key={m.memberId}>
                          <td className="px-3 py-2.5"><span className="flex items-center gap-2"><MemberAvatar name={memberName(m.memberId)} color={member(m.memberId)?.color} size="sm" />{memberName(m.memberId)}</span></td>
                          <td className="px-3 py-2.5 text-right tabular font-medium">{m.done}</td>
                          <td className="px-3 py-2.5 text-right tabular">{due ? `${Math.round((m.onTime / due) * 100)}%` : '—'}</td>
                          <td className="hidden px-3 py-2.5 text-right tabular sm:table-cell">{m.covered}</td>
                          <td className="hidden px-3 py-2.5 text-right tabular sm:table-cell">{m.skipped}</td>
                          <td className={cn('px-3 py-2.5 text-right tabular', m.overdueNow && 'font-medium text-destructive')}>{m.overdueNow}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </Card>
              <Card className="gap-3 p-4">
                <h3 className="text-sm font-semibold">Done by area</h3>
                {choreStats.byArea.length === 0 ? <p className="text-sm text-muted-foreground">Nothing done in this period.</p> : (
                  <ul className="space-y-2">
                    {choreStats.byArea.map((a) => {
                      const meta = CHORE_CATEGORIES[a.category]
                      const max = choreStats.byArea[0].done
                      return (
                        <li key={a.category} className="space-y-1">
                          <div className="flex justify-between text-xs"><span>{meta.label}</span><span className="tabular font-medium">{a.done}</span></div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${(a.done / max) * 100}%`, background: meta.color }} /></div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </Card>
            </div>
          </Section>
        </div>
      )}
    </>
  )
}
