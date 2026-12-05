import { Suspense, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useTheme } from 'next-themes'
import { Building, Check, ChevronsUpDown, LogOut, Menu, Monitor, Moon, MoreHorizontal, Sun, Wifi, WifiOff } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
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
import { useAuth } from '@/hooks/useAuth'
import { useOnline } from '@/hooks/useOnline'
import { useProperty } from '@/hooks/useProperty'
import { initials, titleCase } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'
import { GROUP_LABELS, MOBILE_PRIMARY, NAV, type NavItem } from './nav'
import { NotificationBell, useNotificationRefresh } from './NotificationBell'

function useVisibleNav() {
  const { can } = useAuth()
  const { propertyId } = useProperty()
  return NAV.filter((n) => !n.permission || can(n.permission, propertyId))
}

function NavList({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const groups = (['overview', 'finance', 'operations', 'admin'] as const).map((g) => ({ g, items: items.filter((i) => i.group === g) }))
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
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </nav>
  )
}

function PropertySwitcher() {
  const { properties, property, setPropertyId } = useProperty()
  if (!property) return null
  if (properties.length <= 1) {
    return (
      <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-card/60 px-2.5 py-1.5 text-sm">
        <Building className="size-4 shrink-0 text-primary" />
        <span className="truncate font-medium">{property.name}</span>
      </div>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="min-w-0 max-w-64 justify-between gap-2">
          <Building className="size-4 text-primary" />
          <span className="truncate">{property.name}</span>
          <ChevronsUpDown className="size-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Properties</DropdownMenuLabel>
        {properties.map((p) => (
          <DropdownMenuItem key={p.id} onClick={() => setPropertyId(p.id)}>
            <span className="truncate">{p.name}</span>
            {!p.is_active && <span className="ml-1 text-xs text-muted-foreground">(archived)</span>}
            {p.id === property.id && <Check className="ml-auto" />}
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
  const { profile, roles, signOut, session } = useAuth()
  const name = profile?.full_name || profile?.email || session?.user.email || ''
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full" aria-label="Account menu">
          <Avatar className="size-8">
            <AvatarFallback className="bg-primary/15 text-xs font-semibold text-primary">{initials(name)}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="truncate text-xs text-muted-foreground">{roles.map(titleCase).join(', ') || 'No role'}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">Theme</DropdownMenuLabel>
        <ThemeMenuItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => signOut()} variant="destructive">
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AppShell() {
  const items = useVisibleNav()
  const [moreOpen, setMoreOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const location = useLocation()
  const online = useOnline()
  useNotificationRefresh()

  const primary = items.filter((i) => MOBILE_PRIMARY.includes(i.to))
  const more = items.filter((i) => !MOBILE_PRIMARY.includes(i.to))

  return (
    <div className="min-h-dvh bg-background">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-sidebar lg:flex">
        <div className="px-5 py-5">
          <Logo />
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-6">
          <NavList items={items} />
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="pt-safe sticky top-0 z-20 border-b bg-background/80 backdrop-blur-xl">
          <div className="flex h-14 items-center gap-2 px-4 sm:px-6">
            <Button variant="ghost" size="icon" className="hidden md:inline-flex lg:hidden" onClick={() => setDrawerOpen(true)} aria-label="Open navigation">
              <Menu />
            </Button>
            <div className="lg:hidden md:hidden">
              <Logo className="[&_p:last-child]:hidden" />
            </div>
            <div className="hidden min-w-0 md:block">
              <PropertySwitcher />
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <OnlineBadge />
              <NotificationBell />
              <UserMenu />
            </div>
          </div>
          {!online && (
            <div className="border-t border-warning/30 bg-warning/10 px-4 py-1.5 text-center text-xs font-medium text-warning sm:hidden">
              Offline — showing cached screens. Changes are disabled until you reconnect.
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1400px] px-4 pb-28 pt-5 sm:px-6 lg:pb-10">
          <div className="mb-4 md:hidden">
            <PropertySwitcher />
          </div>
          <Suspense fallback={<PageLoading />}>
            <Outlet key={location.pathname.split('/')[1]} />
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
          </div>
        </SheetContent>
      </Sheet>

      {/* Mobile bottom navigation */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t bg-background/90 backdrop-blur-xl md:hidden" aria-label="Primary">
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
                {item.label.split(' ')[0]}
              </NavLink>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              className="flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted-foreground"
            >
              <MoreHorizontal className="size-5" />
              More
            </button>
          </li>
        </ul>
      </nav>
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="max-h-[80dvh] rounded-t-2xl">
          <SheetHeader>
            <SheetTitle>All modules</SheetTitle>
          </SheetHeader>
          <div className="grid grid-cols-3 gap-2 overflow-y-auto px-4 pb-6">
            {more.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMoreOpen(false)}
                className={({ isActive }) =>
                  cn('flex flex-col items-center gap-2 rounded-xl border p-3 text-center text-xs font-medium', isActive ? 'border-primary/40 bg-primary/10 text-primary' : 'bg-card')
                }
              >
                <item.icon className="size-5" />
                {item.label}
              </NavLink>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
