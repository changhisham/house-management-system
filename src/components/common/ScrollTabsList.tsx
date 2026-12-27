import { useEffect, useRef, type ReactNode } from 'react'
import { TabsList } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

/**
 * A tab bar that stays on one line and scrolls sideways when there isn't
 * room (phones), instead of wrapping out of its box. The selected tab is
 * scrolled into view, e.g. when a link opens Settings on a later tab.
 */
export function ScrollTabsList({ value, className, children }: { value: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const active = ref.current?.querySelector<HTMLElement>('[data-state="active"]')
    active?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [value])
  return (
    <div ref={ref} className={cn('-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden', className)}>
      <TabsList className="w-max justify-start [&>button]:flex-none [&>button]:px-3">{children}</TabsList>
    </div>
  )
}
