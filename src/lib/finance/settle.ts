/**
 * Optional settle-up suggestions. Given each member's net position
 * (positive = owed money, negative = owes), greedily match the largest
 * debtor with the largest creditor. Produces at most n − 1 transfers and
 * never changes anyone's net outcome. Suggestions only — nothing is
 * recorded until a member records an actual transfer.
 */
import type { Cents } from '@/lib/money'

export interface Suggestion {
  from: string
  to: string
  cents: Cents
}

export function suggestSettlements(nets: Array<{ memberId: string; cents: Cents }>): Suggestion[] {
  const total = nets.reduce((a, n) => a + n.cents, 0)
  if (total !== 0) throw new Error('Member balances must sum to zero.')
  const debtors = nets.filter((n) => n.cents < 0).map((n) => ({ id: n.memberId, left: -n.cents }))
  const creditors = nets.filter((n) => n.cents > 0).map((n) => ({ id: n.memberId, left: n.cents }))
  const out: Suggestion[] = []
  const byLargest = (a: { left: number; id: string }, b: { left: number; id: string }) => b.left - a.left || a.id.localeCompare(b.id)
  while (debtors.some((d) => d.left > 0) && creditors.some((c) => c.left > 0)) {
    debtors.sort(byLargest)
    creditors.sort(byLargest)
    const d = debtors[0]
    const c = creditors[0]
    const x = Math.min(d.left, c.left)
    out.push({ from: d.id, to: c.id, cents: x })
    d.left -= x
    c.left -= x
  }
  return out
}
