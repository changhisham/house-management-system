import { useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChevronRight, Home, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { AppVersion, NavRowGroup, type NavRow } from '@/components/common/NavRows'
import { MemberAvatar } from '@/components/common/display'
import { memberDisplayName, useHousehold } from '@/hooks/useHousehold'
import { useUnreadNotices } from '@/features/house/api'
import { SETTINGS_SECTIONS, settingsPath } from '@/features/settings/sections'
import type { NavItem } from './nav'

export const OPEN_MORE_EVENT = 'homebase:open-more'

/** Opens the phone "More" screen from anywhere, e.g. a settings page's back button. */
export function openMoreSheet() {
  window.dispatchEvent(new Event(OPEN_MORE_EVENT))
}

/** Where More was scrolled to, so reopening it (e.g. Back from a settings screen) lands in the same place. */
let savedScroll = 0

/** One line under each page name, so people know what's inside before tapping. */
const DESCRIPTIONS: Record<string, string> = {
  '/rent': 'Monthly shares and landlord payments',
  '/expenses': 'Groceries, supplies and receipts',
  '/reports': 'Spending trends and monthly totals',
  '/movein': 'Booking, deposits and advance rental',
  '/calendar': 'House events and what’s due',
  '/notices': 'House news, rules and the Wi-Fi password',
  '/notes': 'Account numbers, passwords and contacts',
  '/remarks': 'Feedback, questions and suggestions',
  '/maintenance': 'Repairs and who’s fixing them',
  '/inventory': 'Shared things in the house',
  '/documents': 'Tenancy agreement and receipts',
  '/members': 'Who lives here, shares and invites',
  '/activity': 'Everything that happened, newest first',
}

const SECTIONS: Array<{ title: string; paths: string[] }> = [
  { title: 'Money', paths: ['/rent', '/expenses', '/movein', '/reports'] },
  { title: 'Around the house', paths: ['/calendar', '/notices', '/notes', '/remarks', '/maintenance', '/inventory', '/documents'] },
  { title: 'People', paths: ['/members', '/activity'] },
]

/** Full-screen "More" on phones: the pages that don't fit in the bottom bar, grouped and described, then every settings screen. */
export function MoreSheet({ open, onOpenChange, items }: { open: boolean; onOpenChange: (o: boolean) => void; items: NavItem[] }) {
  const { household, members } = useHousehold()
  const { count: unread } = useUnreadNotices()
  const location = useLocation()
  const close = () => onOpenChange(false)
  const scroller = useRef<HTMLDivElement>(null)
  const pages = items.filter((i) => i.to !== '/settings')
  const byPath = new Map(pages.map((i) => [i.to, i]))
  const listed = new Set(SECTIONS.flatMap((s) => s.paths))
  // Anything added to the nav later still shows up, before Settings.
  const groups = [...SECTIONS, { title: 'Other', paths: pages.map((i) => i.to).filter((p) => !listed.has(p)) }]
    .map((s) => ({
      title: s.title,
      rows: s.paths
        .map((p) => byPath.get(p))
        .filter((i): i is NavItem => Boolean(i))
        .map((i): NavRow => ({
          to: i.to,
          label: i.label,
          description: DESCRIPTIONS[i.to],
          icon: i.icon,
          active: location.pathname.startsWith(i.to),
          trailing: i.badge === 'notices' && unread > 0 ? <span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-[10px] font-semibold leading-5 text-primary-foreground" aria-label={`${unread} unread`}>{unread}</span> : undefined,
        })),
    }))
    .filter((g) => g.rows.length > 0)
  const currentTab = location.pathname === '/settings' ? new URLSearchParams(location.search).get('tab') : null
  const settingsRows: NavRow[] = SETTINGS_SECTIONS.map((s) => ({ to: settingsPath(s.value), label: s.label, description: s.description, icon: s.icon, active: currentTab === s.value }))

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        ref={scroller}
        side="bottom"
        showCloseButton={false}
        className="gap-0 overflow-y-auto pb-safe outline-none data-[side=bottom]:h-dvh data-[side=bottom]:border-t-0"
        onScroll={(e) => (savedScroll = e.currentTarget.scrollTop)}
        onOpenAutoFocus={(e) => {
          // Restore the last position instead of jumping to the top (focus would scroll to the close button).
          e.preventDefault()
          const el = scroller.current
          if (!el) return
          el.focus({ preventScroll: true })
          el.scrollTop = savedScroll
          requestAnimationFrame(() => (el.scrollTop = savedScroll))
        }}
        tabIndex={-1}
      >
        {/* Pinned, and clear of the notch: this whole sheet scrolls, and the close button must never scroll away with it. */}
        <div className="sticky top-0 z-10 bg-popover pt-safe">
          <SheetHeader className="flex-row items-start justify-between gap-3 border-b px-4 pt-4 pb-3">
            <div>
              <SheetTitle className="text-2xl font-semibold tracking-tight">More</SheetTitle>
              <SheetDescription>Everything else in your house</SheetDescription>
            </div>
            <SheetClose asChild>
              <Button variant="ghost" className="-mr-2 size-11" aria-label="Close"><X className="size-5" /></Button>
            </SheetClose>
          </SheetHeader>
        </div>

        <div className="space-y-6 px-4 pt-4 pb-8">
          {household && (
            <Link to="/members" onClick={close} className="flex items-center gap-3 rounded-2xl border bg-card p-4 transition-colors active:bg-accent">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Home className="size-6" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{household.name}</span>
                <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="flex -space-x-1.5">
                    {members.slice(0, 4).map((m) => <MemberAvatar key={m.id} name={memberDisplayName(m)} color={m.color} size="sm" className="ring-2 ring-card" />)}
                  </span>
                  {members.length} {members.length === 1 ? 'housemate' : 'housemates'}
                </span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
            </Link>
          )}

          {groups.map((g) => <NavRowGroup key={g.title} title={g.title} rows={g.rows} onNavigate={close} />)}
          <NavRowGroup title="Settings" rows={settingsRows} onNavigate={close} />
          <AppVersion />
        </div>
      </SheetContent>
    </Sheet>
  )
}
