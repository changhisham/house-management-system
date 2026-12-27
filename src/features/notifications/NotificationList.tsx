import { Link } from 'react-router-dom'
import { formatDateTime, formatRelative } from '@/lib/dates'
import { cn } from '@/lib/utils'
import type { AppNotification } from '@/lib/types'
import { categoryIcon } from './api'

export function NotificationList({ items, onOpen, compact }: { items: AppNotification[]; onOpen?: (n: AppNotification) => void; compact?: boolean }) {
  return (
    <ul>
      {items.map((n) => {
        const Icon = categoryIcon(n.category)
        const body = (
          <>
            <Icon className={cn('mt-0.5 size-4 shrink-0', n.read_at ? 'text-muted-foreground' : 'text-primary')} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className={cn('block text-sm', compact && 'truncate', !n.read_at && 'font-medium')}>{n.title}</span>
              {n.body && <span className={cn('block text-xs text-muted-foreground', compact ? 'truncate' : 'line-clamp-2')}>{n.body}</span>}
              <span className="block text-xs text-muted-foreground" title={formatDateTime(n.created_at)}>{formatRelative(n.created_at)}</span>
            </span>
            {!n.read_at && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
          </>
        )
        return (
          <li key={n.id}>
            {n.link ? (
              <Link to={n.link} onClick={() => onOpen?.(n)} className="flex items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-muted">{body}</Link>
            ) : (
              <button type="button" onClick={() => onOpen?.(n)} className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted">{body}</button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
