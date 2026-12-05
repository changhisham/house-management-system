import { Armchair, Bath, CookingPot, Frame, Package, Refrigerator, SprayCan, Tv, type LucideIcon } from 'lucide-react'
import { useRow, useRows } from '@/hooks/useData'
import { daysUntil } from '@/lib/dates'
import { supabase } from '@/lib/supabase'
import type { InventoryItem, ItemCategory, ItemCondition, MaintenanceIssue, Ownership } from '@/lib/types'
import { useHouseKey } from '@/features/chores/api'

export const ITEM_CATEGORIES: Record<ItemCategory, { label: string; icon: LucideIcon; color: string }> = {
  kitchen: { label: 'Kitchen', icon: CookingPot, color: '#f59e0b' },
  appliance: { label: 'Appliances', icon: Refrigerator, color: '#a78bfa' },
  furniture: { label: 'Furniture', icon: Armchair, color: '#f472b6' },
  electronics: { label: 'Electronics', icon: Tv, color: '#60a5fa' },
  cleaning: { label: 'Cleaning', icon: SprayCan, color: '#2dd4bf' },
  bathroom: { label: 'Bathroom', icon: Bath, color: '#38bdf8' },
  decor: { label: 'Decor', icon: Frame, color: '#fb923c' },
  other: { label: 'Other', icon: Package, color: '#94a3b8' },
}
export const ITEM_CATEGORY_OPTIONS = Object.entries(ITEM_CATEGORIES).map(([value, c]) => ({ value, label: c.label }))

export const CONDITIONS: Record<ItemCondition, { label: string; tone: 'green' | 'teal' | 'blue' | 'amber' | 'red' }> = {
  new: { label: 'New', tone: 'green' },
  good: { label: 'Good', tone: 'teal' },
  fair: { label: 'Fair', tone: 'blue' },
  poor: { label: 'Poor', tone: 'amber' },
  broken: { label: 'Broken', tone: 'red' },
}
export const CONDITION_OPTIONS = Object.entries(CONDITIONS).map(([value, c]) => ({ value, label: c.label }))

export const OWNERSHIP: Record<Ownership, { label: string; hint: string }> = {
  shared: { label: 'Shared', hint: 'Belongs to the house (bought together)' },
  personal: { label: 'Personal', hint: 'Belongs to one housemate, but lives in a shared space' },
  landlord: { label: 'Landlord’s', hint: 'Came with the house: stays when you move out' },
}
export const OWNERSHIP_OPTIONS = Object.entries(OWNERSHIP).map(([value, o]) => ({ value, label: o.label }))

/** Days until the warranty ends (negative = ended), or null if none. */
export const warrantyDays = (i: Pick<InventoryItem, 'warranty_until'>) => (i.warranty_until ? daysUntil(i.warranty_until) : null)

export function useInventory() {
  const key = useHouseKey()
  return useRows<InventoryItem>([...key, 'inventory'], () => supabase.from('inventory_items').select('*').eq('household_id', key[1]).order('name'), Boolean(key[1]))
}

export function useInventoryItem(id: string) {
  const key = useHouseKey()
  return useRow<InventoryItem>([...key, 'inventory-item', id], () => supabase.from('inventory_items').select('*').eq('id', id).single(), Boolean(id))
}

export function useItemIssues(itemId: string) {
  const key = useHouseKey()
  return useRows<MaintenanceIssue>([...key, 'item-issues', itemId], () => supabase.from('v_maintenance').select('*').eq('inventory_item_id', itemId).order('created_at', { ascending: false }), Boolean(itemId))
}
