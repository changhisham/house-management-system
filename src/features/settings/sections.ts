import { Bell, ClipboardCheck, Home, Palette, ShieldCheck, Tags, UserRound, Wallet, type LucideIcon } from 'lucide-react'

export type SettingsSection = 'profile' | 'security' | 'household' | 'money' | 'reminders' | 'notifications' | 'categories' | 'appearance'

/** Each settings screen, in menu order. Opened at /settings?tab=<value>. */
export const SETTINGS_SECTIONS: Array<{ value: SettingsSection; label: string; description: string; icon: LucideIcon }> = [
  { value: 'profile', label: 'My profile', description: 'Your name, short name and phone', icon: UserRound },
  { value: 'security', label: 'Security', description: 'Password and two-step login', icon: ShieldCheck },
  { value: 'household', label: 'House', description: 'House name, address and members', icon: Home },
  { value: 'money', label: 'Money', description: 'Rent day and default split', icon: Wallet },
  { value: 'reminders', label: 'Chores and reminders', description: 'When reminders go out', icon: ClipboardCheck },
  { value: 'notifications', label: 'Notifications', description: 'Phone alerts and what you hear about', icon: Bell },
  { value: 'categories', label: 'Categories', description: 'Bill and expense categories', icon: Tags },
  { value: 'appearance', label: 'Appearance', description: 'Light or dark mode', icon: Palette },
]

export const settingsPath = (value: SettingsSection) => `/settings?tab=${value}`
