import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { formatMoney, toCents, type Cents } from '@/lib/money'
import { titleCase } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Numeric } from '@/lib/types'
import { initials } from '@/lib/format'

export function Money({ value, cents, className, sign, muted }: { value?: Numeric | null; cents?: Cents; className?: string; sign?: boolean; muted?: boolean }) {
  const c = cents ?? toCents(value ?? 0)
  return <span className={cn('tabular whitespace-nowrap', muted && c === 0 && 'text-muted-foreground', className)}>{formatMoney(c, { sign })}</span>
}

const TONES: Record<string, string> = {
  green: 'bg-success/10 text-success',
  amber: 'bg-warning/12 text-warning',
  red: 'bg-destructive/10 text-destructive',
  blue: 'bg-info/10 text-info',
  teal: 'bg-primary/10 text-primary',
  gray: 'bg-muted text-muted-foreground',
}

const STATUS_TONE: Record<string, keyof typeof TONES> = {
  active: 'green', left: 'gray', owner: 'teal', member: 'gray',
  pending: 'amber', accepted: 'green', expired: 'gray', revoked: 'gray',
  // bills / expenses
  unpaid: 'amber', paid: 'green', recorded: 'green', void: 'gray',
  // rent
  open: 'blue', collecting: 'blue', collected: 'teal', landlord_paid: 'amber', settled: 'green',
  // obligations / transfers
  partial: 'amber', reversed: 'gray', offset: 'teal',
  // later phases
  todo: 'gray', in_progress: 'blue', done: 'green', cancelled: 'gray',
  low: 'gray', medium: 'blue', high: 'amber', urgent: 'red',
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()

export function StatusBadge({ status, label, tone, className }: { status: string; label?: string; tone?: keyof typeof TONES; className?: string }) {
  const t = tone ?? STATUS_TONE[status] ?? 'gray'
  return (
    <Badge className={cn('rounded-sm px-1.5', TONES[t], className)}>
      {label ?? sentence(titleCase(status))}
    </Badge>
  )
}

export interface Stat {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: 'warning' | 'destructive' | 'success'
}

const STAT_TONE = { warning: 'text-warning', destructive: 'text-destructive', success: 'text-success' }

/** Key figures as one unboxed strip: a short statement on phones, columns from tablet up. */
export function Stats({ items, className }: { items: Stat[]; className?: string }) {
  return (
    <dl className={cn('mb-7 divide-y border-y sm:flex sm:divide-x sm:divide-y-0', className)}>
      {items.map((s) => (
        <div key={s.label} className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 py-2.5 sm:flex sm:min-w-0 sm:flex-1 sm:flex-col sm:items-start sm:px-5 sm:py-3.5 sm:first:pl-0 sm:last:pr-0">
          <dt className="text-sm text-muted-foreground">{s.label}</dt>
          <dd className={cn('text-right text-base font-semibold sm:mt-0.5 sm:text-left sm:text-xl', s.tone && STAT_TONE[s.tone])}>{s.value}</dd>
          {s.hint && <dd className="col-span-2 max-w-full truncate text-xs text-muted-foreground sm:mt-0.5">{s.hint}</dd>}
        </div>
      ))}
    </dl>
  )
}

export function KeyValue({ items, className }: { items: Array<[string, ReactNode]>; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-1 gap-x-10 border-t sm:grid-cols-2', className)}>
      {items.map(([k, v]) => (
        <div key={k} className="flex min-w-0 items-baseline justify-between gap-4 border-b py-2.5 text-sm">
          <dt className="shrink-0 text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words text-right font-medium">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ColorDot({ color, className }: { color: string; className?: string }) {
  return <span className={cn('inline-block size-2.5 shrink-0 rounded-full', className)} style={{ backgroundColor: color }} />
}

export function MemberAvatar({ name, color, size = 'md', className }: { name: string; color?: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const dims = { sm: 'size-6 text-[10px]', md: 'size-8 text-xs', lg: 'size-11 text-sm' }[size]
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-[#14201a]', dims, className)}
      style={{ backgroundColor: `color-mix(in oklch, ${color ?? '#8cc9a4'} 72%, white)` }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}

/** Signed money with colour: positive = owed to you (green), negative = you owe (amber). */
export function NetMoney({ cents, className }: { cents: Cents; className?: string }) {
  return <Money cents={cents} sign className={cn(cents > 0 ? 'text-success' : cents < 0 ? 'text-warning' : 'text-muted-foreground', className)} />
}
