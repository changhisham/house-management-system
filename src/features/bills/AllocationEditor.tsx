import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, Lock, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Money } from '@/components/common/display'
import { EmptyState, LoadingState } from '@/components/common/states'
import { rpc, useMut, useRows } from '@/hooks/useData'
import { useProperty } from '@/hooks/useProperty'
import { allocateBill, validateManualLines, type AllocationMethod, type Participant, type Proration, type VacancyPolicy } from '@/lib/finance/allocation'
import { daysInclusive, eligibleOccupancies } from '@/lib/finance/eligibility'
import { formatMoney, fromCents, isValidMoneyInput, parseMoneyInput, toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { AllocationTemplate, Bill, BillAllocation, BillAllocationLine, ContributionRule, Occupancy } from '@/lib/types'
import { cn } from '@/lib/utils'
import { FINANCE_KEYS } from '../payments/dialogs'

type OccRow = Occupancy & { occupants: { full_name: string }; rooms: { name: string } }

interface PState {
  include: boolean
  value: string // weight | percent | fixed amount (string input)
}

const METHOD_LABEL: Record<AllocationMethod, string> = { equal: 'Equal shares', percentage: 'Percentage', fixed: 'Custom amounts' }

export function AllocationEditor({ bill, draft, canEdit, canFinalize }: { bill: Bill; draft: (BillAllocation & { bill_allocation_lines: BillAllocationLine[] }) | null; canEdit: boolean; canFinalize: boolean }) {
  const { propertyId } = useProperty()
  const occ = useRows<OccRow>(['occupancies', 'bill', bill.id], () =>
    supabase.from('occupancies').select('*, occupants(full_name), rooms(name)').eq('property_id', bill.property_id)
      .lte('start_date', bill.period_end).or(`end_date.is.null,end_date.gte.${bill.period_start}`))
  const rules = useRows<ContributionRule>(['contribution_rules', 'bill', bill.id], () =>
    supabase.from('occupant_contribution_rules').select('*, occupancies!inner(property_id)').eq('occupancies.property_id', bill.property_id))
  const templates = useRows<AllocationTemplate>(['allocation_templates', propertyId], () =>
    supabase.from('allocation_templates').select('*').eq('property_id', propertyId).eq('is_active', true).order('name'))

  const [method, setMethod] = useState<AllocationMethod>(draft?.method ?? 'equal')
  const [proration, setProration] = useState<Proration>(draft?.proration ?? 'none')
  const [vacancy, setVacancy] = useState<VacancyPolicy>(draft?.vacancy_policy ?? 'redistribute')
  const [allowOwner, setAllowOwner] = useState(toCents(draft?.owner_remainder ?? 0) > 0)
  const [templateId, setTemplateId] = useState<string | null>(draft?.template_id ?? null)
  const [state, setState] = useState<Record<string, PState>>({})
  const [overrides, setOverrides] = useState<Record<string, string> | null>(null) // manual line edits
  const [confirmFinalize, setConfirmFinalize] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const billCents = toCents(bill.amount)

  const eligible = useMemo(() => {
    const rows = eligibleOccupancies(occ.data ?? [], bill.period_start, bill.period_end)
    return rows.sort((a, b) => a.rooms.name.localeCompare(b.rooms.name))
  }, [occ.data, bill.period_start, bill.period_end])

  // Initialise per-occupant inputs from draft lines, else contribution rules
  useEffect(() => {
    if (!occ.data || !rules.data) return
    const init: Record<string, PState> = {}
    for (const o of eligible) {
      const line = draft?.bill_allocation_lines.find((l) => l.occupant_id === o.occupant_id)
      const occRules = rules.data.filter((r) => r.occupancy_id === o.id)
      const rule = occRules.find((r) => r.bill_category_id === bill.bill_category_id) ?? occRules.find((r) => r.bill_category_id === null)
      if (draft) {
        init[o.occupant_id] = { include: Boolean(line), value: line?.basis_value != null ? String(Number(line.basis_value)) : method === 'fixed' ? fromCents(toCents(line?.amount ?? 0)) : '1' }
      } else if (rule?.mode === 'exempt') {
        init[o.occupant_id] = { include: false, value: '1' }
      } else {
        init[o.occupant_id] = { include: true, value: rule?.mode === 'weight' ? String(Number(rule.value)) : String(Number(o.bill_share_weight ?? 1)) }
      }
    }
    setState(init)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [occ.data, rules.data, draft?.id])

  const applyTemplate = (id: string) => {
    const t = templates.data?.find((x) => x.id === id)
    if (!t) return
    setTemplateId(id)
    setMethod(t.method)
    setProration(t.proration)
    setVacancy(t.vacancy_policy)
    setAllowOwner(t.allow_owner_remainder || t.vacancy_policy === 'owner_absorbs')
    setOverrides(null)
    setState((s) => {
      const next = { ...s }
      for (const o of eligible) {
        const rv = t.room_values.find((r) => r.room_id === o.room_id)
        if (rv) next[o.occupant_id] = { include: true, value: t.method === 'fixed' ? fromCents(toCents(rv.value)) : String(rv.value) }
        else if (t.method === 'equal') next[o.occupant_id] = { include: next[o.occupant_id]?.include ?? true, value: String(Number(o.bill_share_weight ?? 1)) }
      }
      return next
    })
  }

  const changeMethod = (m: AllocationMethod) => {
    setMethod(m)
    setOverrides(null)
    setState((s) => {
      const included = eligible.filter((o) => s[o.occupant_id]?.include)
      const next = { ...s }
      for (const o of eligible) {
        const cur = s[o.occupant_id] ?? { include: true, value: '1' }
        next[o.occupant_id] = {
          ...cur,
          value: m === 'equal' ? String(Number(o.bill_share_weight ?? 1)) : m === 'percentage' ? (included.length ? (100 / included.length).toFixed(2) : '0') : included.length ? fromCents(Math.floor(billCents / included.length)) : '0.00',
        }
      }
      return next
    })
  }

  const participants: Participant[] = eligible.map((o) => {
    const st = state[o.occupant_id] ?? { include: true, value: '1' }
    const num = Number(st.value)
    return {
      occupantId: o.occupant_id,
      occupancyId: o.id,
      roomId: o.room_id,
      name: o.occupants.full_name,
      startDate: o.start_date,
      endDate: o.end_date,
      eligibleDaysOverride: o.eligible_days,
      exempt: !st.include,
      weight: method === 'equal' ? (Number.isFinite(num) ? num : 0) : undefined,
      percent: method === 'percentage' ? (Number.isFinite(num) ? num : 0) : undefined,
      fixedCents: method === 'fixed' ? (isValidMoneyInput(st.value) ? parseMoneyInput(st.value) : 0) : undefined,
    }
  })

  const result = allocateBill({ billCents, periodStart: bill.period_start, periodEnd: bill.period_end, method, proration, vacancyPolicy: vacancy, allowOwnerRemainder: allowOwner, participants })

  // Manual overrides turn the preview into custom amounts; validated against the bill
  const lines = result.lines.map((l) => ({ ...l, amountCents: overrides && overrides[l.occupantId] !== undefined && isValidMoneyInput(overrides[l.occupantId]) ? parseMoneyInput(overrides[l.occupantId]) : l.amountCents }))
  const manual = overrides !== null
  const allocated = lines.reduce((a, l) => a + l.amountCents, 0)
  const ownerRemainder = manual ? (allowOwner ? Math.max(0, billCents - allocated) : 0) : result.ownerRemainderCents
  const manualCheck = validateManualLines(billCents, lines.map((l) => l.amountCents), ownerRemainder)
  const errors = manual ? [...(overrides && Object.values(overrides).some((v) => v !== '' && !isValidMoneyInput(v)) ? ['Enter valid amounts.'] : []), ...manualCheck.errors] : result.errors
  const difference = manual ? manualCheck.differenceCents : result.differenceCents
  const valid = errors.length === 0 && difference === 0
  const periodDays = daysInclusive(bill.period_start, bill.period_end)

  const payload = () => ({
    p_bill_id: bill.id,
    p_method: manual ? 'fixed' : method,
    p_proration: proration,
    p_vacancy_policy: vacancy,
    p_owner_remainder: fromCents(ownerRemainder),
    p_template_id: templateId,
    p_lines: lines.map((l) => ({ occupant_id: l.occupantId, occupancy_id: l.occupancyId, room_id: l.roomId, basis_value: l.basisValue, eligible_days: l.eligibleDays, period_days: l.periodDays, amount: fromCents(l.amountCents) })),
  })
  const saveDraft = useMut(() => rpc<string>('save_allocation_draft', payload()), { invalidate: [['bills'], ['allocation']], success: 'Draft allocation saved' })
  const finalize = useMut(async (reason: string) => {
    const id = await rpc<string>('save_allocation_draft', payload())
    return rpc('finalize_bill_allocation', { p_allocation_id: id, p_reason: reason || 'Allocation finalized' })
  }, { invalidate: [...FINANCE_KEYS, ['allocation']], success: 'Allocation finalized — occupants have been charged' })
  const removeDraft = useMut(() => rpc('delete_allocation_draft', { p_allocation_id: draft!.id }), { invalidate: [['bills'], ['allocation']], success: 'Draft discarded' })

  if (occ.isLoading || rules.isLoading) return <LoadingState rows={4} />

  return (
    <Card className="gap-5 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Allocate to occupants</h3>
          <p className="text-sm text-muted-foreground">{eligible.length} eligible occupant{eligible.length === 1 ? '' : 's'} for this {periodDays}-day period. {draft ? 'Editing saved draft.' : ''}</p>
        </div>
        {(templates.data?.length ?? 0) > 0 && canEdit && (
          <Select value={templateId ?? undefined} onValueChange={applyTemplate}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Apply template…" /></SelectTrigger>
            <SelectContent>{templates.data!.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label>Method</Label>
          <Select value={method} onValueChange={(v) => changeMethod(v as AllocationMethod)} disabled={!canEdit}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{(Object.keys(METHOD_LABEL) as AllocationMethod[]).map((m) => <SelectItem key={m} value={m}>{METHOD_LABEL[m]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Proration</Label>
          <Select value={proration} onValueChange={(v) => { setProration(v as Proration); setOverrides(null) }} disabled={!canEdit}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="none">None (full share)</SelectItem><SelectItem value="daily">By days in residence</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Vacant days</Label>
          <Select value={vacancy} onValueChange={(v) => { setVacancy(v as VacancyPolicy); setOverrides(null) }} disabled={!canEdit || proration === 'none' || method !== 'equal'}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="redistribute">Shared by occupants</SelectItem><SelectItem value="owner_absorbs">Covered by owner/house</SelectItem></SelectContent>
          </Select>
        </div>
        <label className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 lg:mt-6">
          <span className="text-sm">Owner/house remainder</span>
          <Switch checked={allowOwner} onCheckedChange={setAllowOwner} disabled={!canEdit} />
        </label>
      </div>

      {eligible.length === 0 ? (
        <EmptyState title="No occupants during this period" description="Enable owner/house remainder to finalize this bill with the full amount assigned to the owner." className="py-6" />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="w-10 px-3 py-2" />
                <th className="px-3 py-2 text-left font-medium">Occupant</th>
                <th className="px-3 py-2 text-right font-medium">Days</th>
                <th className="px-3 py-2 text-right font-medium">{method === 'equal' ? 'Shares' : method === 'percentage' ? '%' : 'Amount (RM)'}</th>
                <th className="px-3 py-2 text-right font-medium">Allocated</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {eligible.map((o) => {
                const st = state[o.occupant_id] ?? { include: true, value: '1' }
                const line = lines.find((l) => l.occupantId === o.occupant_id)
                return (
                  <tr key={o.occupant_id} className={cn(!st.include && 'text-muted-foreground')}>
                    <td className="px-3 py-2">
                      <Checkbox checked={st.include} disabled={!canEdit} aria-label={`Include ${o.occupants.full_name}`}
                        onCheckedChange={(c) => { setState((s) => ({ ...s, [o.occupant_id]: { ...st, include: Boolean(c) } })); setOverrides(null) }} />
                    </td>
                    <td className="px-3 py-2">
                      <p className="font-medium text-foreground">{o.occupants.full_name}</p>
                      <p className="text-xs text-muted-foreground">{o.rooms.name}{!st.include ? ' · excluded' : ''}</p>
                    </td>
                    <td className="tabular px-3 py-2 text-right">{o.eligible_days}/{periodDays}</td>
                    <td className="px-3 py-2 text-right">
                      <Input value={st.value} disabled={!canEdit || !st.include} inputMode="decimal" className="ml-auto h-8 w-24 text-right tabular" aria-label="Share value"
                        onChange={(e) => { setState((s) => ({ ...s, [o.occupant_id]: { ...st, value: e.target.value } })); setOverrides(null) }} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      {line ? (
                        <Input value={overrides?.[o.occupant_id] ?? fromCents(line.amountCents)} disabled={!canEdit} inputMode="decimal"
                          className={cn('ml-auto h-8 w-28 text-right font-medium tabular', manual && overrides?.[o.occupant_id] !== undefined && 'border-primary')} aria-label="Allocated amount"
                          onChange={(e) => setOverrides({ ...Object.fromEntries(lines.map((l) => [l.occupantId, fromCents(l.amountCents)])), ...(overrides ?? {}), [o.occupant_id]: e.target.value })} />
                      ) : <span>—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {result.excluded.length > 0 && <p className="text-xs text-muted-foreground">Excluded: {result.excluded.map((e) => `${e.name} (${e.reason.toLowerCase()})`).join(', ')}</p>}
      {manual && <p className="text-xs text-primary">Custom amounts entered — will be saved as a custom-amount allocation. <button className="underline" onClick={() => setOverrides(null)}>Reset to calculated</button></p>}

      <div className="grid gap-3 rounded-xl bg-muted/40 p-4 text-sm sm:grid-cols-4">
        <div><p className="text-xs text-muted-foreground">Bill amount</p><Money cents={billCents} className="font-semibold" /></div>
        <div><p className="text-xs text-muted-foreground">Allocated to occupants</p><Money cents={allocated} className="font-semibold" /></div>
        <div><p className="text-xs text-muted-foreground">Owner/house remainder</p><Money cents={ownerRemainder} className="font-semibold" /></div>
        <div><p className="text-xs text-muted-foreground">Difference</p>
          <span className={cn('flex items-center gap-1 font-semibold', difference === 0 ? 'text-success' : 'text-destructive')}>
            {difference === 0 ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}{formatMoney(difference)}
          </span>
        </div>
      </div>
      {errors.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
          {errors.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}
      {bill.is_estimate && <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">This bill is an estimate. You can save a draft, but finalizing requires the actual amount.</p>}

      {canEdit && (
        <div className="flex flex-wrap justify-end gap-2">
          {draft && <Button variant="ghost" onClick={() => setConfirmDelete(true)}><Trash2 /> Discard draft</Button>}
          <Button variant="outline" disabled={saveDraft.isPending || bill.status === 'void'} onClick={() => saveDraft.mutate(undefined)}>
            {saveDraft.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save draft
          </Button>
          {canFinalize && (
            <Button disabled={!valid || bill.is_estimate || finalize.isPending || bill.status === 'void'} onClick={() => setConfirmFinalize(true)}>
              <Lock /> Finalize allocation
            </Button>
          )}
        </div>
      )}

      <ConfirmDialog open={confirmFinalize} onOpenChange={setConfirmFinalize} title="Finalize this allocation?"
        description={<>Occupants will be charged {formatMoney(allocated)} in total{ownerRemainder ? ` and ${formatMoney(ownerRemainder)} is recorded as owner/house share` : ''}. Finalized allocations cannot be edited — later corrections are made with auditable adjustments.</>}
        confirmLabel="Finalize" onConfirm={(reason) => finalize.mutateAsync(reason)} requireReason={false}>
        <ul className="max-h-48 divide-y overflow-y-auto rounded-lg border text-sm">
          {lines.map((l) => <li key={l.occupantId} className="flex justify-between px-3 py-1.5"><span>{l.name}</span><Money cents={l.amountCents} /></li>)}
        </ul>
      </ConfirmDialog>
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title="Discard draft?" description="The saved draft allocation will be deleted." confirmLabel="Discard" destructive onConfirm={() => removeDraft.mutateAsync(undefined)} />
    </Card>
  )
}
