/**
 * Finance data access. Every finance query lives under ['finance', householdId]
 * so any money mutation invalidates all balances at once — a stale balance
 * is never shown after a write.
 */
import { useHousehold } from '@/hooks/useHousehold'
import { useMut, useRow, useRows, rpc } from '@/hooks/useData'
import { supabase } from '@/lib/supabase'
import type {
  Adjustment, Allocation, Bill, Category, Expense, MemberBalance, Obligation, PairBalance,
  RentContribution, RentPayment, RentPeriod, SplitRow, Transfer,
} from '@/lib/types'

export function useFinanceKey() {
  const { householdId } = useHousehold()
  return ['finance', householdId] as const
}

export function useCategories(kind: 'bill' | 'expense', includeArchived = false) {
  const { householdId } = useHousehold()
  return useRows<Category>(['categories', householdId, kind, includeArchived], () => {
    let q = supabase.from(kind === 'bill' ? 'bill_categories' : 'expense_categories').select('*').eq('household_id', householdId)
    if (!includeArchived) q = q.eq('is_archived', false)
    return q.order('sort_order').order('name')
  }, Boolean(householdId))
}

export function useBills() {
  const key = useFinanceKey()
  return useRows<Bill>([...key, 'bills'], () => supabase.from('v_bills').select('*').eq('household_id', key[1]).order('due_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }), Boolean(key[1]))
}

export function useBill(id: string) {
  const key = useFinanceKey()
  return useRow<Bill>([...key, 'bill', id], () => supabase.from('v_bills').select('*').eq('id', id).single(), Boolean(id))
}

export function useBillSplits(id: string) {
  const key = useFinanceKey()
  return useRows<SplitRow>([...key, 'bill-splits', id], () => supabase.from('bill_splits').select('id,member_id,share_amount,percent_bp').eq('bill_id', id), Boolean(id))
}

export function useExpenses() {
  const key = useFinanceKey()
  return useRows<Expense>([...key, 'expenses'], () => supabase.from('v_expenses').select('*').eq('household_id', key[1]).order('spent_on', { ascending: false }).order('created_at', { ascending: false }), Boolean(key[1]))
}

export function useExpense(id: string) {
  const key = useFinanceKey()
  return useRow<Expense>([...key, 'expense', id], () => supabase.from('v_expenses').select('*').eq('id', id).single(), Boolean(id))
}

export function useExpenseSplits(id: string) {
  const key = useFinanceKey()
  return useRows<SplitRow>([...key, 'expense-splits', id], () => supabase.from('expense_splits').select('id,member_id,share_amount,percent_bp').eq('expense_id', id), Boolean(id))
}

export function useRentPeriods() {
  const key = useFinanceKey()
  return useRows<RentPeriod>([...key, 'rent'], () => supabase.from('v_rent_periods').select('*').eq('household_id', key[1]).order('period_month', { ascending: false }), Boolean(key[1]))
}

export function useRentPeriod(id: string) {
  const key = useFinanceKey()
  return useRow<RentPeriod>([...key, 'rent', id], () => supabase.from('v_rent_periods').select('*').eq('id', id).single(), Boolean(id))
}

export function useRentContributions(periodId: string) {
  const key = useFinanceKey()
  return useRows<RentContribution>([...key, 'rent-contributions', periodId], () => supabase.from('v_rent_contributions').select('*').eq('rent_period_id', periodId), Boolean(periodId))
}

export function useRentPayments(periodId: string) {
  const key = useFinanceKey()
  return useRows<RentPayment>([...key, 'rent-payments', periodId], () => supabase.from('rent_payments').select('*').eq('rent_period_id', periodId).order('paid_on'), Boolean(periodId))
}

export function usePairBalances() {
  const key = useFinanceKey()
  return useRows<PairBalance>([...key, 'pairs'], () => supabase.from('v_pair_balances').select('*').eq('household_id', key[1]), Boolean(key[1]))
}

export function useMemberBalances() {
  const key = useFinanceKey()
  return useRows<MemberBalance>([...key, 'member-balances'], () => supabase.from('v_member_balances').select('*').eq('household_id', key[1]), Boolean(key[1]))
}

export function useObligations(filter: { sourceType?: string; sourceId?: string; openOnly?: boolean } = {}) {
  const key = useFinanceKey()
  return useRows<Obligation>([...key, 'obligations', filter], () => {
    let q = supabase.from('v_obligations').select('*').eq('household_id', key[1])
    if (filter.sourceType) q = q.eq('source_type', filter.sourceType)
    if (filter.sourceId) q = q.eq('source_id', filter.sourceId)
    if (filter.openOnly) q = q.gt('outstanding', 0)
    return q.order('due_date', { ascending: true, nullsFirst: false }).order('created_at')
  }, Boolean(key[1]))
}

export function useTransfers() {
  const key = useFinanceKey()
  return useRows<Transfer>([...key, 'transfers'], () => supabase.from('v_transfers').select('*').eq('household_id', key[1]).order('transferred_on', { ascending: false }).order('created_at', { ascending: false }), Boolean(key[1]))
}

export function useAllocations(filter: { transferId?: string; obligationIds?: string[] }) {
  const key = useFinanceKey()
  return useRows<Allocation>([...key, 'allocations', filter], () => {
    let q = supabase.from('transfer_allocations').select('*')
    if (filter.transferId) q = q.eq('transfer_id', filter.transferId)
    if (filter.obligationIds) q = q.in('obligation_id', filter.obligationIds.length ? filter.obligationIds : ['00000000-0000-0000-0000-000000000000'])
    return q.order('created_at')
  }, Boolean(key[1]) && Boolean(filter.transferId || filter.obligationIds))
}

export function useAdjustments() {
  const key = useFinanceKey()
  return useRows<Adjustment>([...key, 'adjustments'], () => supabase.from('financial_adjustments').select('*').eq('household_id', key[1]).order('created_at', { ascending: false }), Boolean(key[1]))
}

/** A finance mutation: calls an RPC and refreshes every finance query. */
export function useFinanceRpc<V extends Record<string, unknown>, R = unknown>(fn: string, success?: string | ((r: R, v: V) => string), onSuccess?: (r: R, v: V) => void) {
  const key = useFinanceKey()
  return useMut<V, R>((vars) => rpc<R>(fn, vars), { invalidate: [key, ['activity']], success, onSuccess })
}

export const PAYMENT_METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'duitnow', label: 'DuitNow' },
  { value: 'tng', label: 'Touch ’n Go eWallet' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
]

export const BILL_PAYMENT_METHODS = [...PAYMENT_METHODS.slice(0, 4), { value: 'card', label: 'Card' }, { value: 'autodebit', label: 'Auto-debit' }, { value: 'other', label: 'Other' }]

export const methodLabel = (m: string | null | undefined) =>
  m === 'offset' ? 'Net-off' : ([...BILL_PAYMENT_METHODS, ...PAYMENT_METHODS].find((x) => x.value === m)?.label ?? (m ? m : '—'))

export const sourceLabel: Record<string, string> = {
  bill: 'Bill',
  expense: 'Expense',
  rent: 'Rent',
  rent_fronted: 'Landlord payment',
  adjustment: 'Adjustment',
}

export const sourcePath = (o: Pick<Obligation, 'source_type' | 'source_id'>) =>
  o.source_type === 'bill' ? `/bills/${o.source_id}` : o.source_type === 'expense' ? `/expenses/${o.source_id}` : o.source_type === 'rent' ? `/rent/${o.source_id}` : null

// ---------- repeating bills ----------

export function useRecurringBills() {
  const key = useFinanceKey()
  return useRows<import('@/lib/types').RecurringBill>([...key, 'recurring'], () => supabase.from('v_recurring_bills').select('*').eq('household_id', key[1]).order('is_active', { ascending: false }).order('title'), Boolean(key[1]))
}

/** Months of varying bills waiting for someone to enter the amount. */
export function useAwaitingRuns() {
  const key = useFinanceKey()
  return useRows<import('@/lib/types').RecurringRun>([...key, 'recurring-awaiting'], () => supabase.from('recurring_bill_runs').select('*').eq('household_id', key[1]).eq('status', 'awaiting').order('period_month'), Boolean(key[1]))
}
