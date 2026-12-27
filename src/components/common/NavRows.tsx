import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { APP_VERSION } from '@/version'

export interface NavRow {
  to: string
  label: string
  description?: string
  icon: LucideIcon
  /** Shown before the arrow, e.g. an unread count. */
  trailing?: ReactNode
  active?: boolean
}

/** A titled group of tappable rows: icon, name, one-line description, arrow. */
export function NavRowGroup({ title, rows, onNavigate, className }: { title?: string; rows: NavRow[]; onNavigate?: () => void; className?: string }) {
  return (
    <section className={className}>
      {title && <h3 className="border-b pb-2 text-sm font-semibold">{title}</h3>}
      <ul className="rows">
        {rows.map((r) => (
          <li key={r.to}>
            <Link to={r.to} onClick={onNavigate} className={cn('flex items-center gap-3.5 rounded-lg px-3 py-3 transition-colors hover:bg-muted active:bg-accent', r.active && 'bg-accent')}>
              <r.icon className="size-5 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{r.label}</span>
                {r.description && <span className="block truncate text-xs text-muted-foreground">{r.description}</span>}
              </span>
              {r.trailing}
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** "HomeBase version 1.1.2", shown under the settings list. */
export function AppVersion({ className }: { className?: string }) {
  return <p className={cn('text-xs text-muted-foreground', className)}>HomeBase version {APP_VERSION}</p>
}
