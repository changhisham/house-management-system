import { Activity, ArrowLeftRight, CalendarDays, ClipboardCheck, Home, LayoutDashboard, Receipt, Settings, ShoppingBag, Users, type LucideIcon } from 'lucide-react'

export interface NavItem {
  to: string
  label: string
  short?: string
  icon: LucideIcon
  group: 'home' | 'money' | 'house'
}

// Only modules that are built appear here — no placeholder screens.
export const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', short: 'Home', icon: LayoutDashboard, group: 'home' },
  { to: '/balances', label: 'Balances & Settle up', short: 'Balances', icon: ArrowLeftRight, group: 'money' },
  { to: '/rent', label: 'Rent', icon: Home, group: 'money' },
  { to: '/bills', label: 'Bills & Utilities', short: 'Bills', icon: Receipt, group: 'money' },
  { to: '/expenses', label: 'Shared Expenses', short: 'Expenses', icon: ShoppingBag, group: 'money' },
  { to: '/chores', label: 'Chores', icon: ClipboardCheck, group: 'house' },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, group: 'house' },
  { to: '/members', label: 'Housemates', icon: Users, group: 'house' },
  { to: '/activity', label: 'Activity', icon: Activity, group: 'house' },
  { to: '/settings', label: 'Settings', icon: Settings, group: 'house' },
]

export const GROUP_LABELS: Record<NavItem['group'], string> = {
  home: 'Home',
  money: 'Money',
  house: 'House',
}

export const MOBILE_PRIMARY = ['/', '/balances', '/bills', '/chores']
