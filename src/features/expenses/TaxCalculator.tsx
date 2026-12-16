import { useState } from 'react'
import { Calculator, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { MoneyInput } from '@/features/finance/forms'
import { bpToPercentString, parsePercentToBp } from '@/lib/finance/split'
import { TAX_PRESETS, computeTax, type TaxLine } from '@/lib/finance/tax'
import { formatMoney, isValidMoneyInput, parseMoneyInput, type Cents } from '@/lib/money'

interface Row {
  key: number
  name: string
  pct: string
  onTop: boolean
}

let nextKey = 1

/**
 * Works out the receipt total from the amount before tax and any number of
 * percentage charges, then hands the total (and a one-line breakdown for the
 * notes) back to the form.
 */
export function TaxCalculator({ onApply }: { onApply: (totalCents: Cents, breakdown: string) => void }) {
  const [open, setOpen] = useState(false)
  const [before, setBefore] = useState('')
  const [rows, setRows] = useState<Row[]>([])

  if (!open) {
    return (
      <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setOpen(true)}>
        <Calculator className="size-3.5" /> Add tax (SST, service charge…)
      </Button>
    )
  }

  const add = (t?: TaxLine) => setRows((r) => [...r, { key: nextKey++, name: t?.name ?? '', pct: t ? bpToPercentString(t.bp) : '', onTop: false }])
  const update = (key: number, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)))

  const beforeCents = before && isValidMoneyInput(before) ? parseMoneyInput(before) : null
  const parsed = rows.map((r) => parsePercentToBp(r.pct))
  const allValid = parsed.every((bp) => bp !== null)
  const result = beforeCents !== null && allValid
    ? computeTax(beforeCents, rows.map((r, i) => ({ name: r.name.trim() || 'Tax', bp: parsed[i]!, onTop: i > 0 && r.onTop })))
    : null

  const apply = () => {
    if (!result || beforeCents === null) return
    const parts = result.lines.map((l) => `${l.name} ${bpToPercentString(l.bp)}% ${formatMoney(l.cents)}`)
    onApply(result.totalCents, [`Before tax ${formatMoney(beforeCents)}`, ...parts].join(' + ') + ` = ${formatMoney(result.totalCents)}`)
    setOpen(false)
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-3" data-testid="tax-calculator">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium"><Calculator className="size-4" /> Tax calculator</p>
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Close tax calculator" onClick={() => setOpen(false)}>
          <X />
        </Button>
      </div>
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Amount before tax</span>
        <MoneyInput value={before} onChange={(e) => setBefore(e.target.value)} aria-label="Amount before tax" />
      </label>

      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.key} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <Input value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} placeholder="Tax name" aria-label="Tax name" className="min-w-0 basis-full sm:basis-auto sm:flex-1" />
                <div className="relative w-24 shrink-0">
                  <Input value={r.pct} onChange={(e) => update(r.key, { pct: e.target.value })} inputMode="decimal" placeholder="0" aria-label={`${r.name || 'Tax'} percentage`} className="pr-7 tabular" aria-invalid={parsed[i] === null && r.pct !== ''} />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                </div>
                <span className="ml-auto w-20 shrink-0 text-right text-sm tabular sm:ml-0">{result ? formatMoney(result.lines[i].cents) : '—'}</span>
                <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Remove ${r.name || 'tax'}`} onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}>
                  <X />
                </Button>
              </div>
              {i > 0 && (
                <label className="flex items-center gap-2 pl-1 text-xs text-muted-foreground">
                  <Checkbox checked={r.onTop} onCheckedChange={(c) => update(r.key, { onTop: c === true })} />
                  Charge it on the taxes above too
                </label>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-1.5">
        {TAX_PRESETS.map((t) => (
          <Button key={`${t.name}${t.bp}`} type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => add(t)}>
            <Plus className="size-3" /> {t.name} {bpToPercentString(t.bp)}%
          </Button>
        ))}
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => add()}>
          <Plus className="size-3" /> Other tax
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-sm">
          Total <span className="font-semibold tabular">{result ? formatMoney(result.totalCents) : '—'}</span>
          {result && result.taxCents > 0 && <span className="text-xs text-muted-foreground"> (tax {formatMoney(result.taxCents)})</span>}
        </p>
        <Button type="button" size="sm" disabled={!result || result.totalCents <= 0} onClick={apply}>
          Use this total
        </Button>
      </div>
      {!allValid && <p className="text-xs text-destructive">Enter each tax as a percentage, e.g. 6 or 8.5.</p>}
    </div>
  )
}
