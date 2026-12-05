import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Package, Plus, ShieldCheck, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataTable, type Column } from '@/components/common/DataTable'
import { PageHeader } from '@/components/common/PageHeader'
import { Money, StatCard, StatusBadge } from '@/components/common/display'
import { EmptyState } from '@/components/common/states'
import { useHousehold } from '@/hooks/useHousehold'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { toCents } from '@/lib/money'
import type { InventoryItem } from '@/lib/types'
import { CONDITIONS, ITEM_CATEGORIES, OWNERSHIP, useInventory, warrantyDays } from './api'
import { ItemForm } from './ItemForm'

export function ItemIcon({ item, className = 'size-8' }: { item: Pick<InventoryItem, 'category'>; className?: string }) {
  const meta = ITEM_CATEGORIES[item.category] ?? ITEM_CATEGORIES.other
  const Icon = meta.icon
  return (
    <span className={`flex ${className} shrink-0 items-center justify-center rounded-lg`} style={{ backgroundColor: `color-mix(in oklch, ${meta.color} 16%, transparent)`, color: meta.color }} aria-hidden="true">
      <Icon className="size-4" />
    </span>
  )
}

export function WarrantyText({ item }: { item: Pick<InventoryItem, 'warranty_until'> }) {
  const d = warrantyDays(item)
  if (d === null) return <span className="text-muted-foreground">—</span>
  if (d < 0) return <span className="text-muted-foreground">Ended {formatDate(item.warranty_until, 'MMM yyyy')}</span>
  if (d <= 30) return <span className="font-medium text-warning">Ends in {d} day{d === 1 ? '' : 's'}</span>
  return <span>Until {formatDate(item.warranty_until, 'd MMM yyyy')}</span>
}

export default function InventoryPage() {
  const items = useInventory()
  const online = useOnline()
  const navigate = useNavigate()
  const { memberName } = useHousehold()
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (params.get('new') !== '1') return
    setOpen(true)
    const p = new URLSearchParams(params)
    p.delete('new')
    setParams(p, { replace: true })
  }, [params, setParams])

  const stats = useMemo(() => {
    const rows = (items.data ?? []).filter((i) => i.status === 'in_use')
    const ending = rows.filter((i) => { const d = warrantyDays(i); return d !== null && d >= 0 && d <= 60 })
    return {
      count: rows.length,
      sharedValue: rows.filter((i) => i.ownership === 'shared' && i.purchase_price !== null).reduce((a, i) => a + toCents(i.purchase_price!) * i.quantity, 0),
      underWarranty: rows.filter((i) => (warrantyDays(i) ?? -1) >= 0).length,
      ending,
    }
  }, [items.data])

  const columns: Column<InventoryItem>[] = [
    {
      key: 'name', header: 'Item', primary: true, value: (i) => `${i.name} ${i.location ?? ''} ${i.serial_number ?? ''}`,
      cell: (i) => (
        <div className="flex items-center gap-2.5">
          <ItemIcon item={i} />
          <div className="min-w-0">
            <p className="truncate font-medium">{i.name}{i.quantity > 1 && <span className="ml-1 text-muted-foreground">×{i.quantity}</span>}</p>
            <p className="truncate text-xs text-muted-foreground">{[ITEM_CATEGORIES[i.category].label, i.location].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
      ),
    },
    { key: 'owner', header: 'Belongs to', value: (i) => (i.ownership === 'personal' ? memberName(i.owner_member_id) : OWNERSHIP[i.ownership].label), cell: (i) => (i.ownership === 'personal' ? memberName(i.owner_member_id) : OWNERSHIP[i.ownership].label) },
    { key: 'condition', header: 'Condition', value: (i) => ['broken', 'poor', 'fair', 'good', 'new'].indexOf(i.condition), cell: (i) => (i.status === 'disposed' ? <StatusBadge status="disposed" label="Gone" tone="gray" /> : <StatusBadge status={i.condition} label={CONDITIONS[i.condition].label} tone={CONDITIONS[i.condition].tone} />) },
    { key: 'warranty', header: 'Warranty', mobileHidden: true, value: (i) => i.warranty_until ?? '', cell: (i) => <WarrantyText item={i} /> },
    { key: 'price', header: 'Price', align: 'right', mobileHidden: true, value: (i) => toCents(i.purchase_price ?? 0), cell: (i) => (i.purchase_price !== null ? <Money value={i.purchase_price} /> : <span className="text-muted-foreground">—</span>) },
    { key: 'bought', header: 'Bought', mobileHidden: true, value: (i) => i.purchase_date ?? '', cell: (i) => formatDate(i.purchase_date) },
  ]

  return (
    <>
      <PageHeader title="Inventory" description="What’s in the house, whose it is, and where the warranty is." actions={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Add item</Button>} />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <StatCard label="Items in the house" value={stats.count} hint="Shared, personal and the landlord’s" icon={Package} />
        <StatCard label="Shared items’ value" value={<Money cents={stats.sharedValue} />} hint="What you paid together" icon={Wallet} tone="blue" />
        <StatCard label="Under warranty" value={stats.underWarranty} hint={stats.ending.length ? `${stats.ending.length} ending within 60 days` : 'None ending soon'} icon={ShieldCheck} tone={stats.ending.length ? 'amber' : 'green'} />
      </div>
      <DataTable
        data={items.data}
        isLoading={items.isLoading}
        error={items.error}
        onRetry={() => items.refetch()}
        columns={columns}
        rowKey={(i) => i.id}
        onRowClick={(i) => navigate(`/inventory/${i.id}`)}
        searchPlaceholder="Search items, rooms, serial numbers…"
        initialSort={{ key: 'name', dir: 'asc' }}
        rowClassName={(i) => (i.status === 'disposed' ? 'opacity-55' : undefined)}
        filters={[
          { key: 'status', label: 'In the house', options: [{ value: 'in_use', label: 'In the house' }, { value: 'disposed', label: 'Gone' }], value: (i) => i.status },
          { key: 'own', label: 'Ownership', options: Object.entries(OWNERSHIP).map(([value, o]) => ({ value, label: o.label })), value: (i) => i.ownership },
          { key: 'cat', label: 'Categories', options: Object.entries(ITEM_CATEGORIES).map(([value, c]) => ({ value, label: c.label })), value: (i) => i.category },
        ]}
        empty={<EmptyState icon={Package} title="Nothing listed yet" description="Add the shared things (rice cooker, vacuum, iron) and note what came with the house, so it’s clear what’s whose when someone moves out." action={<Button onClick={() => setOpen(true)} disabled={!online}><Plus /> Add item</Button>} />}
      />
      <ItemForm open={open} onOpenChange={setOpen} onSaved={(id) => navigate(`/inventory/${id}`)} />
    </>
  )
}
