import {
  Activity,
  BarChart3,
  Boxes,
  Building2,
  CalendarDays,
  CreditCard,
  FileText,
  LayoutDashboard,
  ListChecks,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  permission?: string
  group: 'overview' | 'finance' | 'operations' | 'admin'
}

export const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view', group: 'overview' },
  { to: '/properties', label: 'Property & Rooms', icon: Building2, permission: 'properties.view', group: 'overview' },
  { to: '/occupants', label: 'Occupants', icon: Users, permission: 'occupants.view', group: 'overview' },
  { to: '/bills', label: 'Bills', icon: Receipt, permission: 'bills.view', group: 'finance' },
  { to: '/payments', label: 'Payments', icon: CreditCard, permission: 'payments.view', group: 'finance' },
  { to: '/expenses', label: 'Expenses', icon: Wallet, permission: 'expenses.view', group: 'finance' },
  { to: '/reports', label: 'Reports', icon: BarChart3, permission: 'reports.view', group: 'finance' },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays, permission: 'calendar.view', group: 'operations' },
  { to: '/tasks', label: 'Tasks & Chores', icon: ListChecks, permission: 'tasks.view', group: 'operations' },
  { to: '/maintenance', label: 'Maintenance', icon: Wrench, permission: 'maintenance.view', group: 'operations' },
  { to: '/inventory', label: 'Inventory', icon: Boxes, permission: 'inventory.view', group: 'operations' },
  { to: '/documents', label: 'Documents', icon: FileText, permission: 'documents.view', group: 'operations' },
  { to: '/admins', label: 'Administrators', icon: ShieldCheck, permission: 'admins.manage', group: 'admin' },
  { to: '/activity', label: 'Activity Log', icon: Activity, permission: 'audit.view', group: 'admin' },
  { to: '/settings', label: 'Settings', icon: Settings, group: 'admin' },
]

export const GROUP_LABELS: Record<NavItem['group'], string> = {
  overview: 'Overview',
  finance: 'Finance',
  operations: 'Operations',
  admin: 'Administration',
}

export const MOBILE_PRIMARY = ['/', '/bills', '/payments', '/tasks']
