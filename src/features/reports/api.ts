import { format } from 'date-fns'
import { useRows } from '@/hooks/useData'
import { parseDate } from '@/lib/dates'
import { toCents } from '@/lib/money'
import { supabase } from '@/lib/supabase'
import type { Numeric } from '@/lib/types'

export interface MonthlyRow {
  month: string
  bill_costs: Numeric
  expense_costs: Numeric
  house_costs: Numeric
  allocated: Numeric
  owner_share: Numeric
  collected: Numeric
  refunds: Numeric
}

export function useMonthlyFinancials(propertyId: string, from: string, to: string) {
  return useRows<MonthlyRow>(['reports', 'monthly', propertyId, from, to], () =>
    supabase.rpc('report_monthly_financials', { p_property_id: propertyId, p_from: from, p_to: to }), Boolean(propertyId))
}

export function useCostBreakdown(propertyId: string, from: string, to: string) {
  return useRows<{ source: 'bill' | 'expense'; category: string; color: string; total: Numeric; item_count: number }>(
    ['reports', 'breakdown', propertyId, from, to],
    () => supabase.rpc('report_cost_breakdown', { p_property_id: propertyId, p_from: from, p_to: to }),
    Boolean(propertyId),
  )
}

export function useOccupancyReport(propertyId: string, from: string, to: string) {
  return useRows<{ month: string; room_days: Numeric; occupied_days: Numeric; occupancy_rate: Numeric }>(
    ['reports', 'occupancy', propertyId, from, to],
    () => supabase.rpc('report_occupancy', { p_property_id: propertyId, p_from: from, p_to: to }),
    Boolean(propertyId),
  )
}

/** Chart rows: money in cents, label as "Nov 26". */
export function monthlyChartRows(rows: MonthlyRow[] | undefined) {
  return (rows ?? []).map((r) => ({
    label: format(parseDate(r.month)!, 'MMM yy'),
    bills: toCents(r.bill_costs),
    expenses: toCents(r.expense_costs),
    house: toCents(r.house_costs),
    allocated: toCents(r.allocated),
    owner: toCents(r.owner_share),
    collected: toCents(r.collected),
    refunds: toCents(r.refunds),
  }))
}
