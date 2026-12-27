import { cn } from '@/lib/utils'
import type { Cents } from '@/lib/money'
import { MemberAvatar, Money } from './display'

export interface BalancePerson {
  id: string
  name: string
  color?: string
  cents: Cents
  isMe?: boolean
}

/**
 * Everyone's balance around one zero line. Owing pulls left, being owed pulls
 * right, and each name sits on the empty side so labels and bars never meet.
 */
export function BalanceLine({ people, onSelect, className }: { people: BalancePerson[]; onSelect: (id: string) => void; className?: string }) {
  const max = Math.max(1, ...people.map((p) => Math.abs(p.cents)))
  return (
    <div className={cn('relative', className)}>
      <div className="grid grid-cols-2 pb-2 text-xs text-muted-foreground" aria-hidden="true">
        <span className="pr-4 text-right">Owes</span>
        <span className="pl-4">Is owed</span>
      </div>
      <ul className="relative before:absolute before:inset-y-0 before:left-1/2 before:z-10 before:w-px before:bg-foreground/50">
        {people.map((p) => {
          const owed = p.cents > 0
          const label = (
            <span className={cn('flex min-w-0 flex-col justify-center px-4 leading-tight', owed ? 'items-end text-right' : 'items-start')}>
              <span className="max-w-full truncate text-sm font-medium">{p.isMe ? 'You' : p.name}</span>
              <span className="text-sm">
                {p.cents === 0 ? <span className="text-muted-foreground">Square</span> : <Money cents={Math.abs(p.cents)} className={owed ? 'text-success' : 'text-warning'} />}
              </span>
            </span>
          )
          const bar = (
            <span className={cn('flex min-w-0 items-center py-1.5', !owed && 'justify-end')}>
              {p.cents !== 0 && (
                <span
                  className={cn('flex h-9 min-w-9 animate-lean items-center p-1', owed ? 'origin-left justify-end rounded-r-full bg-owed' : 'origin-right justify-start rounded-l-full bg-owes')}
                  style={{ width: `${(Math.abs(p.cents) / max) * 100}%` }}
                >
                  <MemberAvatar name={p.name} color={p.color} className="size-7 text-[11px]" />
                </span>
              )}
            </span>
          )
          return (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onSelect(p.id)}
                className="grid w-full grid-cols-2 rounded-lg transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40"
                aria-label={`${p.isMe ? 'You' : p.name}: ${p.cents === 0 ? 'square' : `${owed ? (p.isMe ? 'are owed' : 'is owed') : p.isMe ? 'owe' : 'owes'} RM ${(Math.abs(p.cents) / 100).toFixed(2)}`}. See how it’s calculated.`}
              >
                {owed ? <>{label}{bar}</> : <>{bar}{label}</>}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
