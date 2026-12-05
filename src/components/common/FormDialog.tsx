import { useEffect, type ReactNode } from 'react'
import { Controller, useForm, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import type { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

export type FieldType = 'text' | 'textarea' | 'money' | 'number' | 'date' | 'datetime' | 'select' | 'switch' | 'email' | 'tel'

export interface FieldDef {
  name: string
  label: string
  type?: FieldType
  options?: Array<{ value: string; label: string }>
  /** Adds a "None" choice for optional selects (value '__none'). */
  noneLabel?: string
  placeholder?: string
  description?: string
  span?: 1 | 2
  disabled?: boolean
  hidden?: boolean
  inputMode?: 'decimal' | 'numeric' | 'text'
}

type FormValues = Record<string, string | boolean>

/** Normalise DB values (null, numbers) into form-friendly strings. */
export function toFormValues(values: object): FormValues {
  const out: FormValues = {}
  for (const [k, v] of Object.entries(values)) {
    if (typeof v === 'boolean') out[k] = v
    else if (v === null || v === undefined) out[k] = ''
    else if (typeof v === 'number') out[k] = String(v)
    else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) out[k] = v.slice(0, 16)
    else out[k] = String(v)
  }
  return out
}

export function FormDialog<TOut>({
  open,
  onOpenChange,
  title,
  description,
  fields,
  schema,
  defaultValues,
  onSubmit,
  submitLabel = 'Save',
  wide,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  fields: FieldDef[]
  schema: z.ZodType<TOut>
  defaultValues: object
  onSubmit: (values: TOut) => Promise<unknown>
  submitLabel?: string
  wide?: boolean
  children?: ReactNode
}) {
  const form = useForm<FormValues, unknown, TOut>({
    resolver: zodResolver(schema as never) as unknown as Resolver<FormValues, unknown, TOut>,
    defaultValues: toFormValues(defaultValues),
  })

  useEffect(() => {
    if (open) form.reset(toFormValues(defaultValues))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit(values)
      onOpenChange(false)
    } catch {
      /* mutation shows the error toast; keep dialog open */
    }
  })

  return (
    <Dialog open={open} onOpenChange={(o) => !form.formState.isSubmitting && onOpenChange(o)}>
      <DialogContent className={cn('max-h-[92dvh] overflow-y-auto', wide ? 'sm:max-w-2xl' : 'sm:max-w-lg')}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {fields
              .filter((f) => !f.hidden)
              .map((f) => {
                const error = form.formState.errors[f.name]?.message as string | undefined
                const id = `field-${f.name}`
                const type = f.type ?? 'text'
                return (
                  <div key={f.name} className={cn('space-y-1.5', (f.span ?? (type === 'textarea' ? 2 : 1)) === 2 && 'sm:col-span-2')}>
                    {type === 'switch' ? (
                      <Controller
                        control={form.control}
                        name={f.name}
                        render={({ field }) => (
                          <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
                            <span>
                              <span className="text-sm font-medium">{f.label}</span>
                              {f.description && <span className="block text-xs text-muted-foreground">{f.description}</span>}
                            </span>
                            <Switch id={id} checked={Boolean(field.value)} onCheckedChange={field.onChange} disabled={f.disabled} />
                          </label>
                        )}
                      />
                    ) : (
                      <>
                        <Label htmlFor={id}>{f.label}</Label>
                        {type === 'select' ? (
                          <Controller
                            control={form.control}
                            name={f.name}
                            render={({ field }) => (
                              <Select value={(field.value as string) || (f.noneLabel ? '__none' : undefined)} onValueChange={field.onChange} disabled={f.disabled}>
                                <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(error)}>
                                  <SelectValue placeholder={f.placeholder ?? 'Select…'} />
                                </SelectTrigger>
                                <SelectContent>
                                  {f.noneLabel && <SelectItem value="__none">{f.noneLabel}</SelectItem>}
                                  {(f.options ?? []).map((o) => (
                                    <SelectItem key={o.value} value={o.value}>
                                      {o.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          />
                        ) : type === 'textarea' ? (
                          <Textarea id={id} rows={3} placeholder={f.placeholder} disabled={f.disabled} aria-invalid={Boolean(error)} {...form.register(f.name)} />
                        ) : (
                          <div className="relative">
                            {type === 'money' && (
                              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">RM</span>
                            )}
                            <Input
                              id={id}
                              type={type === 'money' || type === 'number' ? 'text' : type === 'datetime' ? 'datetime-local' : type}
                              inputMode={f.inputMode ?? (type === 'money' ? 'decimal' : type === 'number' ? 'numeric' : undefined)}
                              placeholder={f.placeholder ?? (type === 'money' ? '0.00' : undefined)}
                              disabled={f.disabled}
                              aria-invalid={Boolean(error)}
                              className={cn(type === 'money' && 'pl-10 tabular')}
                              autoComplete="off"
                              {...form.register(f.name)}
                            />
                          </div>
                        )}
                        {f.description && !error && <p className="text-xs text-muted-foreground">{f.description}</p>}
                      </>
                    )}
                    {error && <p className="text-xs text-destructive">{error}</p>}
                  </div>
                )
              })}
          </div>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={form.formState.isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Loader2 className="animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
