export function titleCase(s: string | null | undefined): string {
  if (!s) return ''
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

export function initials(name: string | null | undefined): string {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export const options = <T extends string>(values: readonly T[]) => values.map((v) => ({ value: v, label: titleCase(v) }))

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
export const MAINTENANCE_STATUSES = ['reported', 'scheduled', 'in_progress', 'on_hold', 'completed', 'cancelled'] as const
export const MAINTENANCE_CATEGORIES = ['plumbing', 'electrical', 'appliance', 'structural', 'aircon', 'pest', 'cleaning', 'internet', 'other'] as const
export const TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done', 'cancelled'] as const
export const ASSET_CATEGORIES = ['appliance', 'furniture', 'electronics', 'fixture', 'kitchenware', 'other'] as const
export const ASSET_CONDITIONS = ['new', 'good', 'fair', 'poor', 'broken', 'disposed'] as const
export const ROOM_TYPES = ['single', 'double', 'master', 'studio', 'shared', 'other'] as const
export const DOCUMENT_CATEGORIES = ['agreement', 'bill', 'receipt', 'invoice', 'warranty', 'manual', 'photo', 'id', 'insurance', 'other'] as const
export const EVENT_TYPES = ['general', 'inspection', 'meeting', 'cleaning', 'maintenance', 'viewing', 'other'] as const
