import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useTheme } from 'next-themes'
import { ArrowLeftRight, CalendarPlus, Check, ClipboardCheck, Home, LogOut, FileUp, Download, Megaphone, Menu, MessagesSquare, Monitor, Moon, MoreHorizontal, Package, Plus, Receipt, ShoppingBag, Sun, UserRound, Wifi, WifiOff, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { PageLoading } from '@/components/common/states'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'
import { useAuth } from '@/hooks/useAuth'
import { useOnline } from '@/hooks/useOnline'
import { memberDisplayName, useHousehold } from '@/hooks/useHousehold'
import { MemberAvatar } from '@/components/common/display'
import { cn } from '@/lib/utils'
import { useChoreSync } from '@/features/chores/api'
import { RemindersBell } from '@/features/reminders/RemindersBell'
import { useUnreadNotices } from '@/features/house/api'
import { useNotificationsLive } from '@/features/notifications/api'
import { IosInstallSteps } from '@/features/notifications/NotificationSettings'
import { promptInstall, useInstallState } from '@/lib/install'
import { Logo } from './Logo'
import { GROUP_LABELS, MOBILE_PRIMARY, NAV, type NavItem } from './nav'
import { MoreSheet, OPEN_MORE_EVENT } from './MoreSheet'
import { AppVersion } from '@/components/common/NavRows'

function useVisibleNav() {
  return NAV
}

function NavBadge({ item }: { item: NavItem }) {
  const { count } = useUnreadNotices()
  if (item.badge !== 'notices' || !count) return null
  return <span className="ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center text-[10px] font-semibold leading-5 text-primary-foreground" aria-label={`${count} unread`}>{count}</span>
}

function NavList({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const groups = (['home', 'money', 'house'] as const).map((g) => ({ g, items: items.filter((i) => i.group === g) }))
  return (
    <nav className="space-y-5" aria-label="Main">
      {groups
        .filter((x) => x.items.length)
        .map(({ g, items }) => (
          <div key={g}>
            <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/80">{GROUP_LABELS[g]}</p>
            <ul className="space-y-0.5">
              {items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                        isActive && 'bg-sidebar-accent text-sidebar-accent-foreground shadow-[inset_2px_0_0_var(--sidebar-primary)]',
                      )
                    }
                  >
                    <item.icon className="size-4 shrink-0 opacity-80 group-[.active]:text-sidebar-primary" />
                    {item.label}
                    <NavBadge item={item} />
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </nav>
  )
}

function HouseholdBadge() {
  const { household } = useHousehold()
  if (!household) return null
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-card/60 px-2.5 py-1.5 text-sm">
      <Home className="size-4 shrink-0 text-primary" />
      <span className="truncate font-medium">{household.name}</span>
    </div>
  )
}

function QuickAdd() {
  const navigate = useNavigate()
  const online = useOnline()
  const items = [
    { label: 'Shared expense', icon: ShoppingBag, to: '/expenses?new=1' },
    { label: 'Bill', icon: Receipt, to: '/bills?new=1' },
    { label: 'Repayment', icon: ArrowLeftRight, to: '/balances?pay=1' },
    { label: 'Chore', icon: ClipboardCheck, to: '/chores?new=1' },
    { label: 'Event', icon: CalendarPlus, to: '/calendar?new=1' },
    { label: 'Notice', icon: Megaphone, to: '/notices?new=1' },
    { label: 'Repair', icon: Wrench, to: '/maintenance?new=1' },
    { label: 'Remark', icon: MessagesSquare, to: '/remarks?new=1' },
    { label: 'Inventory item', icon: Package, to: '/inventory?new=1' },
    { label: 'Document', icon: FileUp, to: '/documents?new=1' },
  ]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="gap-1.5" disabled={!online} aria-label="Add">
          <Plus /> <span className="hidden sm:inline">Add</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {items.map((i) => (
          <DropdownMenuItem key={i.to} onClick={() => navigate(i.to)}>
            <i.icon /> {i.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function OnlineBadge() {
  const online = useOnline()
  return (
    <span
      className={cn(
        'hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium sm:inline-flex',
        online ? 'border-success/30 text-success' : 'border-warning/40 bg-warning/10 text-warning',
      )}
      role="status"
    >
      {online ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
      {online ? 'Online' : 'Offline · read-only'}
    </span>
  )
}

function ThemeMenuItems() {
  const { theme, setTheme } = useTheme()
  return (
    <>
      {[
        ['light', 'Light', Sun],
        ['dark', 'Dark', Moon],
        ['system', 'System', Monitor],
      ].map(([value, label, Icon]) => {
        const I = Icon as typeof Sun
        return (
          <DropdownMenuItem key={value as string} onClick={() => setTheme(value as string)}>
            <I /> {label as string}
            {theme === value && <Check className="ml-auto" />}
          </DropdownMenuItem>
        )
      })}
    </>
  )
}

function UserMenu() {
  const { profile, signOut, session } = useAuth()
  const { me } = useHousehold()
  const install = useInstallState()
  const [iosSteps, setIosSteps] = useState(false)
  const name = (me && memberDisplayName(me)) || profile?.full_name || profile?.email || session?.user.email || ''
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" aria-label="Account menu">
          <MemberAvatar name={name} color={me?.color} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="truncate text-xs text-muted-foreground">{me?.role === 'owner' ? 'Household owner' : 'Housemate'} · {profile?.email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings?tab=profile">
            <UserRound /> My profile
          </Link>
        </DropdownMenuItem>
        {(install === 'prompt' || install === 'ios') && (
          <DropdownMenuItem onClick={() => (install === 'prompt' ? void promptInstall() : setIosSteps(true))}>
            <Download /> Install app
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">Theme</DropdownMenuLabel>
        <ThemeMenuItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => signOut()} variant="destructive">
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
      <IosInstallSteps open={iosSteps} onOpenChange={setIosSteps} />
    </DropdownMenu>
  )
}

export function AppShell() {
  const items = useVisibleNav()
  const [moreOpen, setMoreOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const location = useLocation()
  const online = useOnline()
  useChoreSync()
  useNotificationsLive()
  const { count: unreadNotices } = useUnreadNotices()
  // A settings page's Back asks for More to open as it navigates; that request must survive the route change below.
  const keepMore = useRef(false)
  useEffect(() => {
    let timer: number | undefined
    const open = () => {
      keepMore.current = true
      window.clearTimeout(timer)
      timer = window.setTimeout(() => (keepMore.current = false), 1000)
      setMoreOpen(true)
    }
    window.addEventListener(OPEN_MORE_EVENT, open)
    return () => {
      window.removeEventListener(OPEN_MORE_EVENT, open)
      window.clearTimeout(timer)
    }
  }, [])
  // Swiping back (or any navigation) must never leave the full-screen More sheet stuck over the page.
  useEffect(() => {
    if (keepMore.current) keepMore.current = false
    else setMoreOpen(false)
  }, [location.pathname, location.search, location.key])

  const primary = items.filter((i) => MOBILE_PRIMARY.includes(i.to))
  const more = items.filter((i) => !MOBILE_PRIMARY.includes(i.to))

  return (
    <div className="min-h-dvh bg-background">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-sidebar lg:flex print:hidden">
        <div className="px-5 py-5">
          <Logo />
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-6">
          <NavList items={items} />
        </div>
        <AppVersion className="border-t px-5 py-3 text-left" />
      </aside>

      <div className="lg:pl-64 print:pl-0">
        <header className="pt-safe sticky top-0 z-20 border-b bg-background/80 backdrop-blur-xl print:hidden">
          <div className="flex h-14 items-center gap-2 px-4 sm:px-6">
            <Button variant="ghost" size="icon" className="hidden md:inline-flex lg:hidden" onClick={() => setDrawerOpen(true)} aria-label="Open navigation">
              <Menu />
            </Button>
            <div className="lg:hidden md:hidden">
              <Logo className="[&_p:last-child]:hidden" />
            </div>
            <div className="hidden min-w-0 md:block">
              <HouseholdBadge />
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <OnlineBadge />
              <QuickAdd />
              <RemindersBell />
              <UserMenu />
            </div>
          </div>
          {!online && (
            <div className="border-t border-warning/30 bg-warning/10 px-4 py-1.5 text-center text-xs font-medium text-warning sm:hidden">
              You’re offline. You can look around, but nothing can be saved until you reconnect.
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1400px] px-4 pb-28 pt-5 sm:px-6 lg:pb-10">
          <div className="mb-4 md:hidden print:hidden">
            <HouseholdBadge />
          </div>
          <Suspense fallback={<PageLoading />}>
            <ErrorBoundary resetKey={location.pathname}>
              <Outlet key={location.pathname.split('/')[1]} />
            </ErrorBoundary>
          </Suspense>
        </main>
      </div>

      {/* Tablet drawer */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="left" className="w-72 bg-sidebar p-0">
          <SheetHeader className="px-5 py-5">
            <SheetTitle asChild>
              <div>
                <Logo />
              </div>
            </SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto px-3 pb-6">
            <NavList items={items} onNavigate={() => setDrawerOpen(false)} />
            <AppVersion className="mt-6 px-3 text-left" />
          </div>
        </SheetContent>
      </Sheet>

      {/* Mobile bottom navigation */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t bg-background/90 backdrop-blur-xl md:hidden print:hidden" aria-label="Primary">
        <ul className="grid grid-cols-5">
          {primary.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  cn('flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground', isActive && 'text-primary')
                }
              >
                <item.icon className="size-5" />
                {item.short ?? item.label}
              </NavLink>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              className="flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground"
            >
              <span className="relative">
                <MoreHorizontal className="size-5" />
                {unreadNotices > 0 && <span className="absolute -right-1 -top-0.5 size-2 rounded-full bg-primary" aria-label="Unread notices" />}
              </span>
              More
            </button>
          </li>
        </ul>
      </nav>
      <MoreSheet open={moreOpen} onOpenChange={setMoreOpen} items={more} />
    </div>
  )
}
