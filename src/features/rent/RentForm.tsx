/** Set up a month's rent: total, due date, who pays the landlord, and each person's contribution (snapshotted). */
import { useEffect, useMemo, useState } from 'react'
import { Loader2, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { MemberAvatar, Money } from '@/components/common/display'
import { memberDisplayName, useHousehold } from '@/hooks/useHousehold'
import { computeSplit } from '@/lib/finance/split'
import { fromCents, isValidMoneyInput, parseMoneyInput, toCents } from '@/lib/money'
import { toISODate } from '@/lib/dates'
import type { RentPeriod } from '@/lib/types'
import { useFinanceRpc } from '@/features/finance/api'
import { Field, MemberSelect, MoneyInput } from '@/features/finance/forms'

function nextMonthValue(periods: RentPeriod[]) {
  const now = new Date()
  const taken = new Set(periods.filter((p) => !p.voided_at).map((p) => p.period_month.slice(0, 7)))
  for (let i = 0; i < 24; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1)
    const v = toISODate(d).slice(0, 7)
    if (!taken.has(v)) return v
  }
  return toISODate(now).slice(0, 7)
}

export function RentForm({ open, onOpenChange, periods, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; periods: RentPeriod[]; onSaved?: (id: string) => void }) {
  const { householdId, members, settings, isOwner, me } = useHousehold()
  const last = periods.find((p) => !p.voided_at)
  const [month, setMonth] = useState('')
  const [total, setTotal] = useState('')
  const [due, setDue] = useState('')
  const [collector, setCollector] = useState('')
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const create = useFinanceRpc<Record<string, unknown>, string>('create_rent_period', 'Rent month set up')

  useEffect(() => {
    if (!open) return
    const m = nextMonthValue(periods)
    setMonth(m)
    const defaults = Object.fromEntries(members.map((x) => [x.id, toCents(x.default_rent_contribution) ? fromCents(toCents(x.default_rent_contribution)) : '']))
    const defaultSum = members.reduce((a, x) => a + toCents(x.default_rent_contribution), 0)
    setTotal(last ? fromCents(toCents(last.total_rent)) : defaultSum ? fromCents(defaultSum) : '')
    setAmounts(defaults)
    setDue(`${m}-${String(settings?.rent_due_day ?? 1).padStart(2, '0')}`)
    setCollector(last?.collector_member_id && members.some((x) => x.id === last.collector_member_id) ? last.collector_member_id : (me?.id ?? ''))
    setNotes('')
    setSubmitted(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const totalCents = isValidMoneyInput(total) ? parseMoneyInput(total) : null
  const sum = useMemo(() => members.reduce((a, m) => a + (isValidMoneyInput(amounts[m.id] || '0') ? parseMoneyInput(amounts[m.id] || '0') : 0), 0), [amounts, members])
  const diff = totalCents === null ? null : totalCents - sum

  const errors: Record<string, string> = {}
  if (!/^\d{4}-\d{2}$/.test(month)) errors.month = 'Choose a month'
  if (!totalCents || totalCents <= 0) errors.total = 'Enter the total rent'
  if (!due) errors.due = 'Choose a due date'
  if (!collector) errors.collector = 'Who pays the landlord?'
  if (members.some((m) => !isValidMoneyInput(amounts[m.id] || '0'))) errors.amounts = 'Enter a valid amount for everyone'
  else if (diff !== null && diff !== 0) errors.amounts = diff > 0 ? `RM ${fromCents(diff)} still to assign` : `RM ${fromCents(-diff)} more than the total`

  const splitEvenly = () => {
    if (!totalCents) return
    const r = computeSplit(totalCents, 'equal', members.map((m) => m.id))
    if (r.ok) setAmounts(Object.fromEntries(r.shares.map((s) => [s.memberId, fromCents(s.cents)])))
  }

  const submit = async () => {
    setSubmitted(true)
    if (Object.keys(errors).length) return
    const id = await create.mutateAsync({
      p_household: householdId, p_period_month: `${month}-01`, p_total_rent: fromCents(totalCents!), p_due_date: due,
      p_collector: collector, p_members: members.map((m) => m.id), p_amounts: members.map((m) => fromCents(parseMoneyInput(amounts[m.id] || '0'))),
      p_notes: notes || null,
    })
    onSaved?.(id)
    onOpenChange(false)
  }
  const err = (k: string) => (submitted ? errors[k] : undefined)

  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Set up a rent month</DialogTitle>
          <DialogDescription>
            Each person’s contribution is saved with this month, so changing the usual amounts later never rewrites history.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Month" error={err('month')}>
            <Input type="month" value={month} onChange={(e) => { setMonth(e.target.value); if (e.target.value) setDue(`${e.target.value}-${String(settings?.rent_due_day ?? 1).padStart(2, '0')}`) }} />
          </Field>
          <Field label="Total rent" error={err('total')}>
            <MoneyInput value={total} onChange={(e) => setTotal(e.target.value)} />
          </Field>
          <Field label="Due to landlord" error={err('due')}>
            <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field label="Who pays the landlord?" error={err('collector')} hint="Everyone else sends their share to this person.">
            <MemberSelect members={members} value={collector} onChange={setCollector} />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Contributions</h3>
            <Button type="button" size="sm" variant="ghost" onClick={splitEvenly} disabled={!totalCents}>
              <Wand2 /> Split evenly
            </Button>
          </div>
          <ul className="divide-y rounded-xl border">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-3 py-2">
                <MemberAvatar name={memberDisplayName(m)} color={m.color} size="sm" />
                <span className="flex-1 text-sm">
                  {memberDisplayName(m)}
                  {m.id === collector && <span className="ml-1.5 text-xs text-muted-foreground">(pays landlord)</span>}
                </span>
                <MoneyInput className="h-8 w-32 text-right" value={amounts[m.id] ?? ''} onChange={(e) => setAmounts({ ...amounts, [m.id]: e.target.value })} aria-label={`${memberDisplayName(m)} contribution`} />
              </li>
            ))}
          </ul>
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">
              Assigned <Money cents={sum} /> of <Money cents={totalCents ?? 0} />
            </span>
            {errors.amounts ? <span className={submitted ? 'text-destructive' : 'text-warning'}>{errors.amounts}</span> : <span className="text-success">Matches the total</span>}
          </div>
          {isOwner && <p className="text-xs text-muted-foreground">Tip: set everyone’s usual contribution under Housemates so this fills itself in.</p>}
        </div>
        <Field label="Notes (optional)">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={create.isPending}>
            {create.isPending && <Loader2 className="animate-spin" />} Set up month
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
