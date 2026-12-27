import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { EmptyState, ErrorState, LoadingState } from './states'

export interface Column<T> {
  key: string
  header: string
  /** Value used for sorting and search. */
  value?: (row: T) => string | number | null | undefined
  cell?: (row: T) => ReactNode
  sortable?: boolean
  align?: 'left' | 'right'
  className?: string
  /** Hide from the mobile card layout. */
  mobileHidden?: boolean
  /** Use as the card title on mobile. */
  primary?: boolean
}

export interface Filter<T> {
  key: string
  label: string
  options: Array<{ value: string; label: string }>
  value: (row: T) => string | null | undefined
}

interface Props<T> {
  data: T[] | undefined
  columns: Column<T>[]
  rowKey: (row: T) => string
  isLoading?: boolean
  error?: unknown
  onRetry?: () => void
  searchPlaceholder?: string
  filters?: Filter<T>[]
  initialSort?: { key: string; dir: 'asc' | 'desc' }
  pageSize?: number
  onRowClick?: (row: T) => void
  toolbar?: ReactNode
  empty?: ReactNode
  footer?: (rows: T[]) => ReactNode
  rowClassName?: (row: T) => string | undefined
}

const PAGE_SIZES = [10, 25, 50, 100]

export function DataTable<T>({
  data,
  columns,
  rowKey,
  isLoading,
  error,
  onRetry,
  searchPlaceholder = 'Search…',
  filters = [],
  initialSort,
  pageSize: initialPageSize = 10,
  onRowClick,
  toolbar,
  empty,
  footer,
  rowClassName,
}: Props<T>) {
  const [search, setSearch] = useState('')
  const [filterValues, setFilterValues] = useState<Record<string, string>>({})
  const [sort, setSort] = useState(initialSort ?? null)
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(initialPageSize)

  const processed = useMemo(() => {
    let rows = data ?? []
    const q = search.trim().toLowerCase()
    if (q) {
      rows = rows.filter((r) =>
        columns.some((c) => {
          const v = c.value?.(r)
          return v !== null && v !== undefined && String(v).toLowerCase().includes(q)
        }),
      )
    }
    for (const f of filters) {
      const v = filterValues[f.key]
      if (v && v !== '__all') rows = rows.filter((r) => f.value(r) === v)
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key)
      if (col?.value) {
        const get = col.value
        rows = [...rows].sort((a, b) => {
          const av = get(a)
          const bv = get(b)
          if (av === bv) return 0
          if (av === null || av === undefined) return 1
          if (bv === null || bv === undefined) return -1
          const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), undefined, { numeric: true })
          return sort.dir === 'asc' ? cmp : -cmp
        })
      }
    }
    return rows
  }, [data, search, filterValues, sort, columns, filters])

  const pageCount = Math.max(1, Math.ceil(processed.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const pageRows = processed.slice(safePage * pageSize, safePage * pageSize + pageSize)
  const activeFilters = Object.values(filterValues).filter((v) => v && v !== '__all').length + (search ? 1 : 0)

  const toggleSort = (key: string) => {
    setSort((s) => (s?.key === key ? (s.dir === 'asc' ? { key, dir: 'desc' } : null) : { key, dir: 'asc' }))
  }

  const primary = columns.find((c) => c.primary) ?? columns[0]

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="relative flex-1 lg:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
            placeholder={searchPlaceholder}
            className="h-9 pl-8"
            aria-label="Search"
          />
        </div>
        {filters.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {filters.map((f) => (
              <Select
                key={f.key}
                value={filterValues[f.key] ?? '__all'}
                onValueChange={(v) => {
                  setFilterValues((s) => ({ ...s, [f.key]: v }))
                  setPage(0)
                }}
              >
                <SelectTrigger className="h-9 min-w-36" aria-label={f.label}>
                  <SelectValue placeholder={f.label} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all">All {f.label.toLowerCase()}</SelectItem>
                  {f.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ))}
          </div>
        )}
        {activeFilters > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch('')
              setFilterValues({})
              setPage(0)
            }}
          >
            <X /> Clear
          </Button>
        )}
        {toolbar && <div className="flex flex-wrap gap-2 lg:ml-auto">{toolbar}</div>}
      </div>

      {isLoading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState error={error} onRetry={onRetry} />
      ) : processed.length === 0 ? (
        (data?.length ?? 0) > 0 ? (
          <EmptyState title="No matching records" description="Try a different search or clear the filters." />
        ) : (
          (empty ?? <EmptyState title="Nothing here yet" />)
        )
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {columns.map((c) => (
                    <TableHead key={c.key} className={cn('h-10 text-xs font-medium text-muted-foreground', c.align === 'right' && 'text-right', c.className)}>
                      {c.sortable !== false && c.value ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(c.key)}
                          className={cn('inline-flex items-center gap-1 hover:text-foreground', c.align === 'right' && 'flex-row-reverse')}
                        >
                          {c.header}
                          {sort?.key === c.key ? (
                            sort.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
                          ) : (
                            <ArrowUpDown className="size-3 opacity-40" />
                          )}
                        </button>
                      ) : (
                        c.header
                      )}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((row) => (
                  <TableRow
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={cn(onRowClick && 'cursor-pointer', rowClassName?.(row))}
                  >
                    {columns.map((c) => (
                      <TableCell key={c.key} className={cn('py-2.5', c.align === 'right' && 'text-right', c.className)}>
                        {c.cell ? c.cell(row) : (c.value?.(row) ?? '—')}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {footer && <div className="border-t bg-muted/30 px-4 py-2.5 text-sm">{footer(processed)}</div>}
          </div>

          {/* Mobile cards */}
          <div className="space-y-2 md:hidden">
            {pageRows.map((row) => (
              <div
                key={rowKey(row)}
                role={onRowClick ? 'button' : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={onRowClick ? (e) => e.key === 'Enter' && onRowClick(row) : undefined}
                className={cn('rounded-xl border bg-card p-3.5 active:bg-muted/50', rowClassName?.(row))}
              >
                <div className="mb-2 font-medium">{primary.cell ? primary.cell(row) : primary.value?.(row)}</div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                  {columns
                    .filter((c) => c !== primary && !c.mobileHidden)
                    .map((c) => (
                      <div key={c.key} className="min-w-0">
                        <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{c.header}</dt>
                        <dd className="truncate">{c.cell ? c.cell(row) : (c.value?.(row) ?? '—')}</dd>
                      </div>
                    ))}
                </dl>
              </div>
            ))}
            {footer && <div className="rounded-xl border bg-muted/30 px-4 py-2.5 text-sm">{footer(processed)}</div>}
          </div>

          <div className="flex flex-col items-center justify-between gap-2 text-sm text-muted-foreground sm:flex-row">
            <span>
              {processed.length === 0 ? 0 : safePage * pageSize + 1}–{Math.min(processed.length, (safePage + 1) * pageSize)} of {processed.length}
            </span>
            <div className="flex items-center gap-2">
              <Select
                value={String(pageSize)}
                onValueChange={(v) => {
                  setPageSize(Number(v))
                  setPage(0)
                }}
              >
                <SelectTrigger className="h-8 w-[88px]" aria-label="Rows per page">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      {s} / page
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" size="icon-sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} aria-label="Previous page">
                <ChevronLeft />
              </Button>
              <span className="tabular min-w-14 text-center">
                {safePage + 1} / {pageCount}
              </span>
              <Button variant="outline" size="icon-sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)} aria-label="Next page">
                <ChevronRight />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
