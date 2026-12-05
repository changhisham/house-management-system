/**
 * Payment allocation: applies a payment to an occupant's outstanding
 * receivables (finalized bill lines and standalone charges).
 *
 * Rules (enforced again server-side in record_payment):
 *   - each allocation > 0 and ≤ that receivable's outstanding
 *   - total allocations ≤ payment amount
 *   - any unallocated remainder requires the explicit credit flow
 */
import type { Cents } from '../money'

export interface Receivable {
  id: string
  kind: 'bill_line' | 'charge'
  dueDate: string
  description?: string
  outstandingCents: Cents
}

export interface PaymentAllocationItem {
  receivableId: string
  kind: Receivable['kind']
  amountCents: Cents
}

export interface AutoAllocateResult {
  allocations: PaymentAllocationItem[]
  allocatedCents: Cents
  excessCents: Cents
}

/** Oldest due first (FIFO), ties by id for determinism. */
export function autoAllocate(paymentCents: Cents, receivables: Receivable[]): AutoAllocateResult {
  if (!Number.isSafeInteger(paymentCents) || paymentCents <= 0) {
    throw new Error('Payment amount must be greater than zero.')
  }
  const open = receivables
    .filter((r) => r.outstandingCents > 0)
    .sort((a, b) => (a.dueDate === b.dueDate ? a.id.localeCompare(b.id) : a.dueDate < b.dueDate ? -1 : 1))

  let remaining = paymentCents
  const allocations: PaymentAllocationItem[] = []
  for (const r of open) {
    if (remaining === 0) break
    const amount = Math.min(remaining, r.outstandingCents)
    allocations.push({ receivableId: r.id, kind: r.kind, amountCents: amount })
    remaining -= amount
  }
  return { allocations, allocatedCents: paymentCents - remaining, excessCents: remaining }
}

export function validatePaymentAllocations(
  paymentCents: Cents,
  allocations: PaymentAllocationItem[],
  receivables: Receivable[],
  excessToCredit: boolean,
): { errors: string[]; allocatedCents: Cents; excessCents: Cents } {
  const errors: string[] = []
  if (!Number.isSafeInteger(paymentCents) || paymentCents <= 0) errors.push('Payment amount must be greater than zero.')

  const byId = new Map(receivables.map((r) => [r.id, r]))
  const seen = new Set<string>()
  let total = 0
  for (const a of allocations) {
    if (a.amountCents === 0) continue
    const r = byId.get(a.receivableId)
    if (!r) {
      errors.push('Allocation targets an unknown balance.')
      continue
    }
    if (seen.has(a.receivableId)) errors.push(`"${r.description ?? 'Balance'}" is allocated more than once.`)
    seen.add(a.receivableId)
    if (!Number.isSafeInteger(a.amountCents) || a.amountCents < 0) {
      errors.push('Allocation amounts must be positive.')
    } else if (a.amountCents > r.outstandingCents) {
      errors.push(`Allocation to "${r.description ?? 'balance'}" exceeds its outstanding amount.`)
    }
    total += a.amountCents
  }
  if (total > paymentCents) errors.push('Allocations exceed the payment amount.')
  const excess = Math.max(0, paymentCents - total)
  if (excess > 0 && !excessToCredit) {
    errors.push('Part of the payment is unallocated. Allocate it, or record the excess as occupant credit.')
  }
  return { errors, allocatedCents: total, excessCents: excess }
}
