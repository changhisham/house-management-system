/**
 * Split editor shared by bills and expenses. Shows a live, exact preview
 * computed with the same algorithm the database uses.
 */
import { useMemo } from 'react'
import { Check, Equal, Percent, PenLine } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { MemberAvatar, Money } from '@/components/common/display'
import { memberDisplayName } from '@/hooks/useHousehold'
import { computeSplit, evenPercentages, bpToPercentString, parsePercentToBp, type SplitMethod } from '@/lib/finance/split'
import { fromCents, isValidMoneyInput, parseMoneyInput, type Cents } from '@/lib/money'
import { cn } from '@/lib/utils'
import type { Member } from '@/lib/types'

export interface SplitState {
  method: SplitMethod
  included: Record<string, boolean>
  values: Record<string, string>
}

export function initialSplitState(members: Member[], method: SplitMethod = 'equal', existing?: Array<{ member_id: string; share_amount: string | number; percent_bp: number | null }>): SplitState {
  const included: Record<string, boolean> = {}
  const values: Record<string, string> = {}
  for (const m of members) {
    const row = existing?.find((e) => e.member_id === m.id)
    included[m.id] = existing ? Boolean(row) : true
    values[m.id] = row ? (method === 'percentage' && row.percent_bp !== null ? bpToPercentString(row.percent_bp) : String(row.share_amount)) : ''
  }
  return { method, included, values }
}

export type SplitPayload =
  | { ok: true; method: SplitMethod; members: string[]; values: Array<string | number> | null; shares: Map<string, Cents> }
  | { ok: false; error: string }

/** Turn editor state into RPC arguments, validated with the same rules as the database. */
export function buildSplitPayload(totalCents: Cents | null, members: Member[], state: SplitState): SplitPayload {
  const ids = members.filter((m) => state.included[m.id]).map((m) => m.id)
  if (!totalCents || totalCents <= 0) return { ok: false, error: 'Enter the total amount first.' }
  if (ids.length === 0) return { ok: false, error: 'Choose at least one person to split with.' }
  let values: number[] = []
  if (state.method === 'percentage') {
    for (const id of ids) {
      const bp = parsePercentToBp(state.values[id] ?? '')
      if (bp === null) return { ok: false, error: 'Enter a percentage (0–100, up to 2 decimals) for everyone included.' }
      values.push(bp)
    }
  } else if (state.method === 'custom') {
    for (const id of ids) {
      const v = (state.values[id] ?? '').trim() || '0'
      if (!isValidMoneyInput(v)) return { ok: false, error: 'Enter a valid amount for everyone included.' }
      values.push(parseMoneyInput(v))
    }
  } else values = []
  const r = computeSplit(totalCents, state.method, ids, values)
  if (!r.ok) return r
  return {
    ok: true,
    method: state.method,
    members: ids,
    values: state.method === 'percentage' ? values : state.method === 'custom' ? values.map(fromCents) : null,
    shares: new Map(r.shares.map((s) => [s.memberId, s.cents])),
  }
}

const METHODS: Array<{ value: SplitMethod; label: string; icon: typeof Equal }> = [
  { value: 'equal', label: 'Equally', icon: Equal },
  { value: 'percentage', label: 'By %', icon: Percent },
  { value: 'custom', label: 'Custom', icon: PenLine },
]

export function SplitEditor({
  members,
  totalCents,
  state,
  onChange,
  payerId,
}: {
  members: Member[]
  totalCents: Cents | null
  state: SplitState
  onChange: (s: SplitState) => void
  payerId?: string | null
}) {
  const payload = useMemo(() => buildSplitPayload(totalCents, members, state), [totalCents, members, state])
  const includedIds = members.filter((m) => state.included[m.id]).map((m) => m.id)

  const setMethod = (method: SplitMethod) => {
    const values = { ...state.values }
    if (method === 'percentage') {
      const even = evenPercentages(includedIds.length)
      includedIds.forEach((id, i) => (values[id] = bpToPercentString(even[i])))
    } else if (method === 'custom' && totalCents) {
      const r = computeSplit(totalCents, 'equal', includedIds)
      if (r.ok) r.shares.forEach((s) => (values[s.memberId] = fromCents(s.cents)))
    }
    onChange({ ...state, method, values })
  }

  const toggle = (id: string) => onChange({ ...state, included: { ...state.included, [id]: !state.included[id] } })

  // Running totals for the helper line.
  let summary: React.ReactNode = null
  if (state.method === 'percentage') {
    const sum = includedIds.reduce((a, id) => a + (parsePercentToBp(state.values[id] ?? '') ?? 0), 0)
    summary = sum === 10000 ? <span className="text-success">100% allocated</span> : <span className="text-warning">{bpToPercentString(10000 - sum)}% left to allocate</span>
  } else if (state.method === 'custom' && totalCents) {
    const sum = includedIds.reduce((a, id) => {
      const v = (state.values[id] ?? '').trim()
      return a + (v && isValidMoneyInput(v) ? parseMoneyInput(v) : 0)
    }, 0)
    const left = totalCents - sum
    summary = left === 0 ? <span className="text-success">Fully allocated</span> : left > 0 ? <span className="text-warning"><Money cents={left} /> left to allocate</span> : <span className="text-destructive"><Money cents={-left} /> over the total</span>
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label="Split method">
        {METHODS.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={state.method === m.value}
            onClick={() => setMethod(m.value)}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors',
              state.method === m.value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <m.icon className="size-3.5" /> {m.label}
          </button>
        ))}
      </div>

      <ul className="divide-y rounded-xl border">
        {members.map((m) => {
          const on = Boolean(state.included[m.id])
          const share = payload.ok ? payload.shares.get(m.id) : undefined
          return (
            <li key={m.id} className={cn('flex items-center gap-3 px-3 py-2', !on && 'opacity-55')}>
              <button
                type="button"
                onClick={() => toggle(m.id)}
                className={cn('flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background')}
                aria-pressed={on}
                aria-label={`${on ? 'Remove' : 'Include'} ${memberDisplayName(m)}`}
              >
                {on && <Check className="size-3.5" />}
              </button>
              <MemberAvatar name={memberDisplayName(m)} color={m.color} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm">
                {memberDisplayName(m)}
                {payerId === m.id && <span className="ml-1.5 text-xs text-muted-foreground">(paid)</span>}
              </span>
              {on && state.method !== 'equal' && (
                <div className="relative w-24">
                  {state.method === 'custom' && <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">RM</span>}
                  <Input
                    value={state.values[m.id] ?? ''}
                    onChange={(e) => onChange({ ...state, values: { ...state.values, [m.id]: e.target.value } })}
                    inputMode="decimal"
                    className={cn('h-8 text-right tabular', state.method === 'custom' ? 'pl-7' : 'pr-6')}
                    aria-label={`${memberDisplayName(m)} ${state.method === 'custom' ? 'amount' : 'percentage'}`}
                    placeholder={state.method === 'custom' ? '0.00' : '0'}
                  />
                  {state.method === 'percentage' && <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>}
                </div>
              )}
              <span className="w-24 text-right text-sm font-medium tabular">{on && share !== undefined ? <Money cents={share} /> : on ? '—' : 'Not included'}</span>
            </li>
          )
        })}
      </ul>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span>{summary}</span>
        {!payload.ok && totalCents ? <span className="text-destructive">{payload.error}</span> : null}
      </div>
    </div>
  )
}
