/**
 * Split engine — an exact mirror of public.compute_splits in SQL.
 * Used for live previews in forms; the database recomputes and is the
 * authority. All arithmetic is in integer sen (cents).
 *
 *   equal:      floor(total/n) each; leftover sen go one each, in member order.
 *   percentage: basis points (100% = 10000) summing to 10000; largest remainder,
 *               ties broken by member order.
 *   custom:     amounts that must sum exactly to the total.
 */
import type { Cents } from '@/lib/money'
import { formatMoney } from '@/lib/money'

export type SplitMethod = 'equal' | 'percentage' | 'custom'

export interface SplitShare {
  memberId: string
  cents: Cents
  percentBp: number | null
}

export type SplitResult = { ok: true; shares: SplitShare[] } | { ok: false; error: string }

export function computeSplit(totalCents: Cents, method: SplitMethod, memberIds: string[], values: number[] = []): SplitResult {
  const n = memberIds.length
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) return { ok: false, error: 'Total must be greater than zero.' }
  if (n === 0) return { ok: false, error: 'Choose at least one person to split with.' }
  if (new Set(memberIds).size !== n) return { ok: false, error: 'Each person can appear only once in a split.' }

  if (method === 'equal') {
    const base = Math.floor(totalCents / n)
    const leftover = totalCents - base * n
    return { ok: true, shares: memberIds.map((id, i) => ({ memberId: id, cents: base + (i < leftover ? 1 : 0), percentBp: null })) }
  }

  if (values.length !== n) return { ok: false, error: method === 'percentage' ? 'Enter a percentage for each person.' : 'Enter an amount for each person.' }

  if (method === 'percentage') {
    if (values.some((v) => !Number.isInteger(v) || v < 0 || v > 10000)) {
      return { ok: false, error: 'Percentages must be between 0% and 100% with at most 2 decimals.' }
    }
    const sum = values.reduce((a, b) => a + b, 0)
    if (sum !== 10000) return { ok: false, error: `Percentages must add up to 100% (currently ${(sum / 100).toFixed(2)}%).` }
    // BigInt keeps total × bp exact for any NUMERIC(12,2) total.
    const T = BigInt(totalCents)
    const rows = values.map((bp, i) => {
      const raw = T * BigInt(bp)
      return { i, floor: Number(raw / 10000n), rem: Number(raw % 10000n) }
    })
    const leftover = totalCents - rows.reduce((a, r) => a + r.floor, 0)
    const bonus = new Set([...rows].sort((a, b) => b.rem - a.rem || a.i - b.i).slice(0, leftover).map((r) => r.i))
    return { ok: true, shares: rows.map((r) => ({ memberId: memberIds[r.i], cents: r.floor + (bonus.has(r.i) ? 1 : 0), percentBp: values[r.i] })) }
  }

  // custom
  if (values.some((v) => !Number.isSafeInteger(v) || v < 0)) return { ok: false, error: 'Custom amounts must be zero or more, with at most 2 decimals.' }
  const sum = values.reduce((a, b) => a + b, 0)
  if (sum !== totalCents) {
    return { ok: false, error: `Custom amounts add up to ${formatMoney(sum)} but the total is ${formatMoney(totalCents)}.` }
  }
  return { ok: true, shares: memberIds.map((id, i) => ({ memberId: id, cents: values[i], percentBp: null })) }
}

/** "33.33" → 3333 basis points; null when the input is not a valid percentage. */
export function parsePercentToBp(input: string): number | null {
  const s = input.trim()
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null
  const [i, f = ''] = s.split('.')
  const bp = Number(i) * 100 + Number((f + '00').slice(0, 2))
  return bp <= 10000 ? bp : null
}

export function bpToPercentString(bp: number): string {
  return (bp / 100).toFixed(2).replace(/\.00$/, '')
}

/** Even percentages for n people, e.g. 3 → [3334, 3333, 3333]. */
export function evenPercentages(n: number): number[] {
  if (n <= 0) return []
  const base = Math.floor(10000 / n)
  const left = 10000 - base * n
  return Array.from({ length: n }, (_, i) => base + (i < left ? 1 : 0))
}
