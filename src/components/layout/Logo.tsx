import { cn } from '@/lib/utils'

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#1f5d45" />
      <path d="M7 15.4 16 8l9 7.4V25H7z" fill="#eef5ef" />
      <path d="M13.5 25v-5.5a2.5 2.5 0 0 1 5 0V25z" fill="#e0a03a" />
    </svg>
  )
}

export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      <p className="title text-base leading-none">HomeBase</p>
    </div>
  )
}
