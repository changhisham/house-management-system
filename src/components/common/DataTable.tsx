import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { groupRows } from '@/lib/group'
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
  /** Hide from the phone layout. */
  mobileHidden?: boolean
  /** Use as the row title on phones. */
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
  /** Splits rows under subheadings while the initial sort is in use. */
  groupBy?: {
    label: (row: T) => string
    /** Fixed order of labels; otherwise groups appear in sort order. */
    order?: string[]
    summary?: (rows: T[]) => ReactNode
  }
}

const PAGE_SIZES = [10, 25, 50, 100]

export function DataTable<T>({
  data,
  columns,
  rowKey,
  isLoading,
  error,
  onRetry,
  searchPlaceholder = 'Search',
  filters = [],
  initialSort,
  pageSize: initialPageSize = 10,
  onRowClick,
  toolbar,
  empty,
  footer,
  rowClassName,
  groupBy,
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

  const grouped = Boolean(groupBy) && sort?.key === initialSort?.key
  const groups = useMemo(() => (grouped && groupBy ? groupRows(processed, groupBy.label, groupBy.order) : []), [grouped, groupBy, processed])
  const ordered = grouped ? groups.flatMap((g) => g.rows) : processed

  const pageCount = Math.max(1, Math.ceil(processed.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const pageRows = ordered.slice(safePage * pageSize, safePage * pageSize + pageSize)
  const activeFilters = Object.values(filterValues).filter((v) => v && v !== '__all').length + (search ? 1 : 0)

  const toggleSort = (key: string) => {
    setSort((s) => (s?.key === key ? (s.dir === 'asc' ? { key, dir: 'desc' } : null) : { key, dir: 'asc' }))
  }

  const primary = columns.find((c) => c.primary) ?? columns[0]
  // On phones the first right-aligned column (the amount) sits beside the title.
  const lead = columns.find((c) => c !== primary && c.align === 'right' && !c.mobileHidden)
  const show = (c: Column<T>, row: T) => (c.cell ? c.cell(row) : (c.value?.(row) ?? '—'))
  const open = (row: T) =>
    onRowClick && {
      tabIndex: 0,
      onClick: () => onRowClick(row),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row)
      },
    }
  /** The group that starts at this row of the page, if any. */
  const startOf = (i: number) => {
    if (!grouped || !groupBy) return null
    const label = groupBy.label(pageRows[i])
    if (i > 0 && groupBy.label(pageRows[i - 1]) === label) return null
    return groups.find((g) => g.label === label) ?? null
  }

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
            className="pl-8"
            aria-label="Search"
          />
        </div>
        {filters.length > 0 && (
          <div className="flex flex-wrap gap-2 max-sm:w-full">
            {filters.map((f) => (
              <Select
                key={f.key}
                value={filterValues[f.key] ?? '__all'}
                onValueChange={(v) => {
                  setFilterValues((s) => ({ ...s, [f.key]: v }))
                  setPage(0)
                }}
              >
                <SelectTrigger className="min-w-32 max-sm:flex-1" aria-label={f.label}>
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
          <div className="-mx-3 hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {columns.map((c) => (
                    <TableHead key={c.key} className={cn('h-9 px-3 text-xs font-medium text-muted-foreground', c.align === 'right' && 'text-right', c.className)} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                      {c.sortable !== false && c.value ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(c.key)}
                          className={cn('group/sort inline-flex items-center gap-1 rounded-sm hover:text-foreground', c.align === 'right' && 'flex-row-reverse', sort?.key === c.key && 'text-foreground')}
                        >
                          {c.header}
                          {sort?.key === c.key ? (
                            sort.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
                          ) : (
                            <ArrowUpDown className="size-3 opacity-0 transition-opacity group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60" />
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
                {pageRows.map((row, i) => {
                  const g = startOf(i)
                  return (
                    <Fragment key={rowKey(row)}>
                      {g && (
                        <TableRow className="hover:bg-transparent">
                          <th scope="rowgroup" colSpan={columns.length} className={cn('px-3 pb-2 text-left', i === 0 ? 'pt-4' : 'pt-7')}>
                            <span className="flex items-baseline justify-between gap-4">
                              <span className="text-sm font-semibold">{g.label}</span>
                              {groupBy?.summary && <span className="text-sm font-normal text-muted-foreground">{groupBy.summary(g.rows)}</span>}
                            </span>
                          </th>
                        </TableRow>
                      )}
                      <TableRow
                        {...open(row)}
                        className={cn('outline-none', onRowClick && 'cursor-pointer focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]', rowClassName?.(row))}
                      >
                        {columns.map((c) => (
                          <TableCell key={c.key} className={cn('px-3 py-2.5', c.primary && 'max-w-80', c.align === 'right' && 'text-right', c.className)}>
                            {show(c, row)}
                          </TableCell>
                        ))}
                      </TableRow>
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>
            {footer && <div className="border-t px-3 pt-3 text-right text-sm">{footer(processed)}</div>}
          </div>

          <div className="md:hidden">
            <ul className="rows">
              {pageRows.map((row, i) => {
                const g = startOf(i)
                return (
                  <li key={rowKey(row)}>
                    {g && (
                      <div className={cn('flex items-baseline justify-between gap-3 border-b px-3 pb-2 text-sm', i === 0 ? 'pt-2' : 'pt-7')}>
                        <h3 className="font-semibold">{g.label}</h3>
                        {groupBy?.summary && <span className="text-muted-foreground">{groupBy.summary(g.rows)}</span>}
                      </div>
                    )}
                    <div role={onRowClick ? 'button' : undefined} {...open(row)} className={cn('rounded-lg px-3 py-3', onRowClick && 'cursor-pointer active:bg-muted', rowClassName?.(row))}>
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 font-medium">{show(primary, row)}</div>
                        {lead && <div className="shrink-0 text-right">{show(lead, row)}</div>}
                      </div>
                      <dl className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                        {columns
                          .filter((c) => c !== primary && c !== lead && !c.mobileHidden)
                          .map((c) => (
                            <div key={c.key} className="flex min-w-0 items-baseline gap-1.5">
                              <dt className={cn('text-muted-foreground', !c.header && 'sr-only')}>{c.header || 'Actions'}</dt>
                              <dd className="min-w-0">{show(c, row)}</dd>
                            </div>
                          ))}
                      </dl>
                    </div>
                  </li>
                )
              })}
            </ul>
            {footer && <div className="border-t pt-3 text-sm">{footer(processed)}</div>}
          </div>

          {/* One short page needs no pager. */}
          {processed.length > PAGE_SIZES[0] && <div className="flex flex-col items-center justify-between gap-2 text-sm text-muted-foreground sm:flex-row">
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
                <SelectTrigger className="h-8 w-28" aria-label="Rows per page">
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
          </div>}
        </>
      )}
    </div>
  )
}
