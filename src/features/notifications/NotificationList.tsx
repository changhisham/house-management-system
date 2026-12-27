import { Link } from 'react-router-dom'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { cn } from '@/lib/utils'
import type { AppNotification } from '@/lib/types'
import { categoryIcon } from './api'

export function NotificationList({ items, onOpen, compact }: { items: AppNotification[]; onOpen?: (n: AppNotification) => void; compact?: boolean }) {
  return (
    <ul className="space-y-0.5">
      {items.map((n) => {
        const Icon = categoryIcon(n.category)
        const body = (
          <>
            <span className={cn('mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full', n.read_at ? 'bg-muted text-muted-foreground' : 'bg-primary/12 text-primary')}>
              <Icon className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn('block text-sm', compact && 'truncate', !n.read_at && 'font-medium')}>{n.title}</span>
              {n.body && <span className={cn('block text-xs text-muted-foreground', compact ? 'truncate' : 'line-clamp-2')}>{n.body}</span>}
              <span className="block text-[11px] text-muted-foreground" title={formatDateTime(n.created_at)}>{formatRelative(n.created_at)}</span>
            </span>
            {!n.read_at && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
          </>
        )
        return (
          <li key={n.id}>
            {n.link ? (
              <Link to={n.link} onClick={() => onOpen?.(n)} className="flex items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted/50">{body}</Link>
            ) : (
              <button type="button" onClick={() => onOpen?.(n)} className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted/50">{body}</button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
