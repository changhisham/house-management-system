import { Calculator, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { bpToPercentString, parsePercentToBp } from '@/lib/finance/split'
import { TAX_PRESETS, type TaxLine } from '@/lib/finance/tax'

export interface TaxRow {
  key: number
  name: string
  pct: string
  onTop: boolean
}

let nextKey = 1

/** Rows that are filled in correctly, as tax lines; null when any row is invalid. */
export function taxLinesFrom(rows: TaxRow[]): TaxLine[] | null {
  const lines: TaxLine[] = []
  for (const [i, r] of rows.entries()) {
    const bp = parsePercentToBp(r.pct)
    if (bp === null) return null
    lines.push({ name: r.name.trim() || 'Tax', bp, onTop: i > 0 && r.onTop })
  }
  return lines
}

/**
 * The receipt's taxes (SST, service charge, …). They're added to each
 * person's share in the split below, so everyone pays tax on their own part.
 */
export function TaxSetup({ open, onOpenChange, rows, onChange }: { open: boolean; onOpenChange: (o: boolean) => void; rows: TaxRow[]; onChange: (rows: TaxRow[]) => void }) {
  if (!open) {
    return (
      <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => { onOpenChange(true); if (rows.length === 0) onChange([newRow(TAX_PRESETS[1])]) }}>
        <Calculator className="size-3.5" /> Receipt has tax? Add SST, service charge…
      </Button>
    )
  }

  const add = (t?: TaxLine) => onChange([...rows, newRow(t)])
  const update = (key: number, patch: Partial<TaxRow>) => onChange(rows.map((x) => (x.key === key ? { ...x, ...patch } : x)))
  const invalid = rows.some((r) => parsePercentToBp(r.pct) === null)

  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-3" data-testid="tax-setup">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium"><Calculator className="size-4" /> Taxes on this receipt</p>
        <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Remove taxes" onClick={() => { onChange([]); onOpenChange(false) }}>
          <X />
        </Button>
      </div>

      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.key} className="space-y-1">
              <div className="flex items-center gap-2">
                <Input value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} placeholder="Tax name" aria-label="Tax name" className="min-w-0 flex-1" />
                <div className="relative w-24 shrink-0">
                  <Input value={r.pct} onChange={(e) => update(r.key, { pct: e.target.value })} inputMode="decimal" placeholder="0" aria-label={`${r.name || 'Tax'} percentage`} className="pr-7 tabular" aria-invalid={parsePercentToBp(r.pct) === null && r.pct !== ''} />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">%</span>
                </div>
                <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Remove ${r.name || 'tax'}`} onClick={() => onChange(rows.filter((y) => y.key !== r.key))}>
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
      {invalid && <p className="text-xs text-destructive">Enter each tax as a percentage, e.g. 6 or 8.5.</p>}
    </div>
  )
}

function newRow(t?: TaxLine): TaxRow {
  return { key: nextKey++, name: t?.name ?? '', pct: t ? bpToPercentString(t.bp) : '', onTop: false }
}
