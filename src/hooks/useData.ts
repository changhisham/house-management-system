/**
 * Thin React Query helpers over Supabase. Writes are blocked while offline
 * (no silent queuing of financial operations) and every mutation reports
 * success or a safe error message.
 */
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from 'sonner'
import { friendlyError } from '@/lib/errors'
import { supabase, unwrap } from '@/lib/supabase'
import { useProperty } from './useProperty'

export function useRows<T>(key: QueryKey, fn: () => PromiseLike<{ data: unknown; error: unknown }>, enabled = true) {
  return useQuery({
    queryKey: key,
    enabled,
    queryFn: async (): Promise<T[]> => unwrap<T[] | null>((await fn()) as { data: unknown; error: { message: string } | null }) ?? [],
  })
}

export function useRow<T>(key: QueryKey, fn: () => PromiseLike<{ data: unknown; error: unknown }>, enabled = true) {
  return useQuery({
    queryKey: key,
    enabled,
    queryFn: async (): Promise<T> => unwrap<T>((await fn()) as { data: unknown; error: { message: string } | null }),
  })
}

interface MutOptions<V, R> {
  success?: string | ((result: R, vars: V) => string)
  invalidate?: QueryKey[]
  onSuccess?: (result: R, vars: V) => void
}

export function useMut<V, R = unknown>(fn: (vars: V) => Promise<R>, opts: MutOptions<V, R> = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (vars: V) => {
      if (!navigator.onLine) throw new Error('You are offline. Changes cannot be saved until you reconnect.')
      return fn(vars)
    },
    onSuccess: async (result, vars) => {
      await Promise.all((opts.invalidate ?? []).map((k) => qc.invalidateQueries({ queryKey: k })))
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(result, vars) : opts.success)
      opts.onSuccess?.(result, vars)
    },
    onError: (err) => toast.error(friendlyError(err)),
  })
}

/** Call a database function and throw on error. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

/** Common lookups scoped to the current property. */
export function useLookups() {
  const { propertyId } = useProperty()
  const rooms = useRows<{ id: string; name: string; status: string; max_occupants: number }>(
    ['rooms', propertyId, 'lookup'],
    () => supabase.from('rooms').select('id,name,status,max_occupants').eq('property_id', propertyId).order('name'),
    Boolean(propertyId),
  )
  const occupants = useRows<{ id: string; full_name: string; status: string }>(
    ['occupants', propertyId, 'lookup'],
    () => supabase.from('occupants').select('id,full_name,status').eq('property_id', propertyId).order('full_name'),
    Boolean(propertyId),
  )
  const admins = useRows<{ id: string; full_name: string | null; email: string; status: string }>(
    ['profiles', 'lookup'],
    () => supabase.from('profiles').select('id,full_name,email,status').eq('status', 'active').order('full_name'),
  )
  const paymentMethods = useRows<{ code: string; name: string; is_active: boolean }>(
    ['payment_methods'],
    () => supabase.from('payment_methods').select('*').order('sort_order'),
  )
  return {
    rooms: rooms.data ?? [],
    occupants: occupants.data ?? [],
    admins: admins.data ?? [],
    paymentMethods: paymentMethods.data ?? [],
    roomName: (id: string | null | undefined) => rooms.data?.find((r) => r.id === id)?.name ?? '—',
    occupantName: (id: string | null | undefined) => occupants.data?.find((o) => o.id === id)?.full_name ?? '—',
    adminName: (id: string | null | undefined) => {
      const a = admins.data?.find((x) => x.id === id)
      return a ? (a.full_name ?? a.email) : '—'
    },
  }
}
