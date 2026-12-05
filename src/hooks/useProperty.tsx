import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase, unwrap } from '@/lib/supabase'
import type { Property } from '@/lib/types'
import { useAuth } from './useAuth'

interface PropertyState {
  properties: Property[]
  property: Property | null
  propertyId: string
  setPropertyId: (id: string) => void
  isLoading: boolean
  error: unknown
}

const PropertyContext = createContext<PropertyState | null>(null)
const STORAGE_KEY = 'homebase.propertyId'

function readStored(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function PropertyProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const [selected, setSelected] = useState<string>(readStored)

  const query = useQuery({
    queryKey: ['properties'],
    enabled: Boolean(session),
    queryFn: async () =>
      unwrap<Property[]>(await supabase.from('properties').select('*').order('is_active', { ascending: false }).order('name')),
  })

  const properties = useMemo(() => query.data ?? [], [query.data])
  const property = properties.find((p) => p.id === selected) ?? properties.find((p) => p.is_active) ?? properties[0] ?? null

  useEffect(() => {
    if (property && property.id !== selected) setSelected(property.id)
  }, [property, selected])

  const setPropertyId = (id: string) => {
    setSelected(id)
    try {
      localStorage.setItem(STORAGE_KEY, id)
    } catch {
      /* storage unavailable — selection lasts for this session */
    }
  }

  return (
    <PropertyContext.Provider
      value={{ properties, property, propertyId: property?.id ?? '', setPropertyId, isLoading: query.isLoading, error: query.error }}
    >
      {children}
    </PropertyContext.Provider>
  )
}

export function useProperty() {
  const ctx = useContext(PropertyContext)
  if (!ctx) throw new Error('useProperty must be used within PropertyProvider')
  return ctx
}
