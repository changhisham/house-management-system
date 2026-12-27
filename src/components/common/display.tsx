import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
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
  green: 'bg-success/12 text-success border-success/25',
  amber: 'bg-warning/12 text-warning border-warning/25',
  red: 'bg-destructive/12 text-destructive border-destructive/25',
  blue: 'bg-info/12 text-info border-info/25',
  teal: 'bg-primary/12 text-primary border-primary/25',
  gray: 'bg-muted text-muted-foreground border-border',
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

export function StatusBadge({ status, label, tone, className }: { status: string; label?: string; tone?: keyof typeof TONES; className?: string }) {
  const t = tone ?? STATUS_TONE[status] ?? 'gray'
  return (
    <Badge variant="outline" className={cn('rounded-md border font-medium capitalize', TONES[t], className)}>
      {label ?? titleCase(status)}
    </Badge>
  )
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'teal',
  className,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: LucideIcon
  tone?: 'teal' | 'green' | 'amber' | 'red' | 'blue'
  className?: string
}) {
  const toneCls = { teal: 'text-primary bg-primary/10', green: 'text-success bg-success/10', amber: 'text-warning bg-warning/10', red: 'text-destructive bg-destructive/10', blue: 'text-info bg-info/10' }[tone]
  return (
    <Card className={cn('gap-0 p-4 sm:p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        {Icon && (
          <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', toneCls)}>
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <div className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </Card>
  )
}

export function KeyValue({ items, className }: { items: Array<[string, ReactNode]>; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2', className)}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 truncate text-sm">{v ?? '—'}</dd>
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
  const c = color ?? '#2dd4bf'
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold', dims, className)}
      style={{
        backgroundColor: `color-mix(in oklch, ${c} 22%, transparent)`,
        color: c,
        boxShadow: `inset 0 0 0 1px color-mix(in oklch, ${c} 35%, transparent)`,
      }}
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
