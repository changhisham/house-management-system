import { useRow, useRows } from '@/hooks/useData'
import { toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { MoveInKind, MoveInPayment } from '@/lib/types'
import { useHouseKey } from '@/features/chores/api'

export const MOVE_IN_KINDS: Record<MoveInKind, string> = {
  booking: 'Booking fee',
  deposit: 'Deposit',
  advance_rent: 'Advance rental',
  security_deposit: 'Security deposit',
  utility_deposit: 'Utility deposit',
  key_deposit: 'Key / access card deposit',
  agency_fee: 'Agent / agency fee',
  other: 'Other',
}
export const MOVE_IN_OPTIONS = Object.entries(MOVE_IN_KINDS).map(([value, label]) => ({ value, label }))

export const paymentName = (p: Pick<MoveInPayment, 'kind' | 'title'>) => p.title || MOVE_IN_KINDS[p.kind]

/** What the house expects back for this payment, in cents (0 if it isn’t refundable). */
export const refundCents = (p: Pick<MoveInPayment, 'refundable' | 'refund_amount' | 'amount'>) => (p.refundable ? toCents(p.refund_amount ?? p.amount) : 0)

export function useMoveInPayment(id: string) {
  const key = useHouseKey()
  return useRow<MoveInPayment>([...key, 'move-in', id], () => supabase.from('move_in_payments').select('*').eq('id', id).single(), Boolean(id))
}

export function useMoveInPayments() {
  const key = useHouseKey()
  return useRows<MoveInPayment>([...key, 'move-in'], () => supabase.from('move_in_payments').select('*').eq('household_id', key[1]).order('paid_on', { ascending: true, nullsFirst: false }).order('created_at'), Boolean(key[1]))
}
