import type { ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { MemberAvatar } from '@/components/common/display'
import { memberDisplayName } from '@/hooks/useHousehold'
import { cn } from '@/lib/utils'
import type { Category, Member } from '@/lib/types'

export function Field({ label, error, hint, children, className, htmlFor }: { label: string; error?: string; hint?: ReactNode; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

export function MoneyInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">RM</span>
      <Input inputMode="decimal" placeholder="0.00" autoComplete="off" className={cn('pl-10 tabular', className)} {...props} />
    </div>
  )
}

export function MemberSelect({ members, value, onChange, id, placeholder = 'Choose a person', disabled }: { members: Member[]; value: string; onChange: (v: string) => void; id?: string; placeholder?: string; disabled?: boolean }) {
  return (
    <Select value={value || undefined} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {members.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            <MemberAvatar name={memberDisplayName(m)} color={m.color} size="sm" /> {memberDisplayName(m)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function CategorySelect({ categories, value, onChange, id }: { categories: Category[]; value: string; onChange: (v: string) => void; id?: string }) {
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Choose a category" />
      </SelectTrigger>
      <SelectContent>
        {categories.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            <span className="inline-block size-2.5 rounded-full" style={{ backgroundColor: c.color }} /> {c.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function OptionSelect({ options, value, onChange, id, placeholder }: { options: Array<{ value: string; label: string }>; value: string; onChange: (v: string) => void; id?: string; placeholder?: string }) {
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder ?? 'Choose…'} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Voiding keeps the record and its history; a reason is required for the audit trail. */
export function VoidDialog({ open, onOpenChange, what, consequence, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; what: string; consequence: ReactNode; onConfirm: (reason: string) => Promise<unknown> }) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Void this ${what}?`}
      description={
        <>
          {consequence} The record stays in your history marked as void. This can’t be undone, but you can record it again.
        </>
      }
      confirmLabel={`Void ${what}`}
      destructive
      requireReason
      reasonLabel="Why are you voiding it? (shown to housemates)"
      onConfirm={onConfirm}
    />
  )
}
