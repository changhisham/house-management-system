/**
 * Balance calculations from immutable ledger entries. This mirrors the
 * `v_receivables` / `v_occupant_balances` views so the UI and tests share
 * one definition of "outstanding".
 *
 *   outstanding = original + Σ adjustments − Σ payment allocations − Σ credit applied
 *
 * Reversal rows are negative payment allocations, so a reversed payment
 * automatically restores the outstanding amount.
 */
import type { Cents } from '../money'

export interface ReceivableLedger {
  id: string
  dueDate: string
  originalCents: Cents
  adjustmentsCents: Cents[]
  /** Payment allocations; reversals appear as negative values. */
  paymentAllocationsCents: Cents[]
  /** Credit applied to this receivable (positive values). */
  creditAppliedCents: Cents[]
}

export type CreditEntryType = 'overpayment' | 'applied' | 'refund' | 'reversal'
export interface CreditEntry {
  type: CreditEntryType
  /** Signed: overpayment +, applied/refund/reversal − */
  amountCents: Cents
}

const sum = (xs: Cents[]) => xs.reduce((a, b) => a + b, 0)

export function receivableTotals(r: ReceivableLedger) {
  const charged = r.originalCents + sum(r.adjustmentsCents)
  const paid = sum(r.paymentAllocationsCents) + sum(r.creditAppliedCents)
  return { chargedCents: charged, paidCents: paid, outstandingCents: charged - paid }
}

export function creditBalance(entries: CreditEntry[]): Cents {
  for (const e of entries) {
    const positive = e.type === 'overpayment'
    if (positive ? e.amountCents <= 0 : e.amountCents >= 0) {
      throw new Error(`Credit entry of type ${e.type} has an invalid sign`)
    }
  }
  return sum(entries.map((e) => e.amountCents))
}

export interface OccupantBalance {
  chargedCents: Cents
  paidCents: Cents
  outstandingCents: Cents
  overdueCents: Cents
  creditCents: Cents
  /** outstanding − credit (negative = occupant is in credit) */
  netCents: Cents
}

export function occupantBalance(receivables: ReceivableLedger[], credit: CreditEntry[], asOf: string): OccupantBalance {
  let charged = 0
  let paid = 0
  let outstanding = 0
  let overdue = 0
  for (const r of receivables) {
    const t = receivableTotals(r)
    charged += t.chargedCents
    paid += t.paidCents
    outstanding += t.outstandingCents
    if (r.dueDate < asOf) overdue += t.outstandingCents
  }
  const creditCents = creditBalance(credit)
  return {
    chargedCents: charged,
    paidCents: paid,
    outstandingCents: outstanding,
    overdueCents: overdue,
    creditCents,
    netCents: outstanding - creditCents,
  }
}

/**
 * House-level summary that keeps the three money concepts distinct:
 * costs the house incurred, amounts allocated to occupants, and cash
 * actually collected. Collections are never added to costs or income.
 */
export function houseSummary(input: {
  billCents: Cents[]
  expenseCents: Cents[]
  allocatedCents: Cents[]
  ownerRemainderCents: Cents[]
  paymentsNetCents: Cents[] // payments + reversals (negative)
  refundsCents: Cents[] // positive values of refunds paid out
}) {
  const houseCosts = sum(input.billCents) + sum(input.expenseCents)
  const allocated = sum(input.allocatedCents)
  const collected = sum(input.paymentsNetCents)
  const refunds = sum(input.refundsCents)
  return {
    houseCostsCents: houseCosts,
    billCostsCents: sum(input.billCents),
    expenseCostsCents: sum(input.expenseCents),
    allocatedCents: allocated,
    ownerShareCents: sum(input.ownerRemainderCents),
    collectedCents: collected,
    refundsCents: refunds,
  }
}
