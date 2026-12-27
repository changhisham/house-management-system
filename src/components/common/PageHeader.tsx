import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

export function PageHeader({
  title,
  description,
  actions,
  back,
  badge,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  back?: { to: string; label: string }
  badge?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        {back && (
          <Link to={back.to} className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ChevronLeft className="size-3.5" /> {back.label}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="title min-w-0 text-[1.625rem] leading-tight break-words">{title}</h1>
          {badge}
        </div>
        {description && <p className="mt-1 max-w-[68ch] text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** A titled block with a rule under its heading. Content sits directly on the page, not in a box. */
export function Section({ title, description, actions, children, className }: { title: ReactNode; description?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="flex min-h-10 items-end justify-between gap-3 border-b pb-2">
        <div className="min-w-0">
          <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
          {description && <p className="max-w-[68ch] text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
      <div className="pt-1">{children}</div>
    </section>
  )
}

/** Small text link used beside section headings. */
export function SectionLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="text-sm font-medium text-primary underline-offset-4 hover:underline">{children}</Link>
}

/** Page body with a quieter side column, split by one vertical rule on desktop. */
export function SideLayout({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] lg:gap-0">
      <div className="min-w-0 space-y-9 lg:pr-10">{children}</div>
      <div className="min-w-0 space-y-9 lg:border-l lg:pl-8">{aside}</div>
    </div>
  )
}
