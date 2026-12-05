/**
 * Thin React Query helpers over Supabase. Writes are blocked while offline
 * (no silent queuing of financial operations) and every mutation reports
 * success or a safe error message.
 */
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from 'sonner'
import { friendlyError } from '@/lib/errors'
import { supabase, unwrap } from '@/lib/supabase'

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

/** Short random key so a double-tapped submit can't record the same money twice. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID()
}
