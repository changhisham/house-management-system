import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Pick exactly one of a few views. */
export function Segmented<T extends string>({ label, options, value, onChange, className }: { label: string; options: ReadonlyArray<{ value: T; label: ReactNode }>; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn('inline-flex max-w-full flex-wrap gap-0.5 rounded-lg bg-muted p-0.5', className)} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 [&_svg]:size-4',
            value === o.value && 'bg-card text-foreground shadow-[0_0_0_1px_var(--border)]',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A filter that is on or off. */
export function FilterChip({ on, onClick, children, className }: { on: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[0.8125rem] transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/40',
        on ? 'border-primary/40 bg-accent font-medium text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        className,
      )}
    >
      {children}
    </button>
  )
}
