/**
 * Receipt tax calculator: amount before tax plus one or more percentage
 * charges (SST, service charge, …), in integer sen. Each charge is rounded
 * to the nearest sen, the way receipts print it.
 */
import type { Cents } from '@/lib/money'

export interface TaxLine {
  name: string
  /** Basis points: 6% = 600. */
  bp: number
  /** Charge on the amount before tax plus the charges listed above it. */
  onTop: boolean
}

export interface TaxResult {
  lines: Array<TaxLine & { cents: Cents }>
  taxCents: Cents
  totalCents: Cents
}

export function computeTax(beforeTax: Cents, taxes: TaxLine[]): TaxResult {
  let running = beforeTax
  const lines = taxes.map((t) => {
    const base = t.onTop ? running : beforeTax
    const cents = Math.round((base * t.bp) / 10000)
    running += cents
    return { ...t, cents }
  })
  return { lines, taxCents: running - beforeTax, totalCents: running }
}

export const TAX_PRESETS: TaxLine[] = [
  { name: 'Service charge', bp: 1000, onTop: false },
  { name: 'SST', bp: 600, onTop: false },
  { name: 'SST', bp: 800, onTop: false },
]
